// Importador contra PostgreSQL (IMP-12 a IMP-24, sin endpoints): validación en seco, resumen y
// aplicación a stock inicial en una sola transacción. Lo que se comprueba aquí es lo que no se puede
// ver sin la base: el mismo lote aplicado dos veces, una falla a mitad que no deja nada, y el saldo
// igual a la suma de los movimientos del kardex.
import { describe, expect, it, vi } from 'vitest';
import { requestContext } from '../../infra/http/index.js';
import { StockService } from '../inventory/index.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { buildXlsx, csvLine, utf8 } from '../../testing/xlsx-builder.js';
import { COMPATIBILITY_COLUMNS, PRODUCT_COLUMNS } from './internal/columns.js';
import {
  type AppliedSummary,
  IMPORT_APPLY_CHUNK,
  type ImportActor,
  ImportBatchService,
} from './internal/import-batch.service.js';

type Row = Partial<Record<(typeof PRODUCT_COLUMNS)[number]['key'], string | undefined>>;

const csv = (rows: Row[]) =>
  utf8(
    [
      csvLine(PRODUCT_COLUMNS.map((c) => c.header)),
      ...rows.map((r) => csvLine(PRODUCT_COLUMNS.map((c) => r[c.key] ?? ''))),
    ].join('\n'),
  );
const product = (code: string, extra: Row = {}): Row => ({
  internalCode: code,
  name: `Repuesto ${code}`,
  brand: 'Marca Importada',
  category: 'Categoría Importada',
  location: 'imp-1',
  quantity: '5',
  unitCost: '12.5',
  currency: 'BOB',
  ...extra,
});
// Sin marca ni categoría: así el test de las ubicaciones no crea la marca que otros tests esperan nueva.
const NO_CATALOG: Row = { brand: undefined, category: undefined };
const accept = {
  acceptBrands: ['marca importada'],
  acceptCategories: ['Categoría Importada'],
  // Las ubicaciones se aceptan como las lista el lote (normalizadas) o como se escribieron.
  acceptLocations: ['imp-1', 'S-1', 'S-2'],
};

// Sin endpoints todavía: el contexto de auditoría que pondría la petición lo pone el test.
const as = <T>(actor: ImportActor, fn: () => Promise<T>) =>
  requestContext.run(
    {
      requestId: `test-importador-${Math.random()}`,
      ip: null,
      userAgent: null,
      organizationId: actor.account.organizationId,
      actorUserId: actor.account.id,
    },
    fn,
  );

describe('importador: lote, validación en seco y aplicación a stock inicial', () => {
  const f = useIdorFixture();
  let service: ImportBatchService;
  let admin: ImportActor;
  let noCost: ImportActor;
  let seller: ImportActor;
  let run = 0;
  const actorOf = async (userId: string): Promise<ImportActor> => {
    const [row] = await f.q<{ organization_id: string }>(
      'select organization_id from app_user where id = $1',
      [userId],
    );
    return { account: { id: userId, organizationId: row!.organization_id } };
  };
  // Cada archivo distinto: el mismo contenido dos veces es el mismo hash.
  const dryRun = (rows: Row[], actor = admin) =>
    as(actor, () =>
      service.dryRun(actor, { bytes: csv(rows), fileName: `lote-${++run}.csv`, branchId: SC1.id }),
    );
  const kardex = (batchId: string) =>
    f.q<{ product_id: string; type: string; quantity: string; unit_cost: string; code: string }>(
      `select m.product_id, m.type::text as type, m.quantity::text as quantity,
              m.unit_cost::text as unit_cost, l.code
       from stock_movement m join location l on l.id = m.location_id
       where m.reference_type = 'import_batch' and m.reference_id = $1
       order by m.created_at`,
      [batchId],
    );
  const batchProducts = (batchId: string) =>
    f.q<{ id: string; sku: string; price_status: string; name: string }>(
      `select p.id, p.sku, p.price_status::text as price_status, p.name
       from import_batch_row r join product p on p.id = r.product_id
       where r.batch_id = $1 order by r.row_number`,
      [batchId],
    );
  const statusOf = async (batchId: string) =>
    (
      await f.q<{ status: string }>(
        'select status::text as status from import_batch where id = $1',
        [batchId],
      )
    )[0]!.status;
  const appliedAudits = (batchId: string) =>
    f.q<{ after: Record<string, unknown> }>(
      "select after from audit_event where action = 'import.applied' and entity_id = $1",
      [batchId],
    );

  // Las ubicaciones nuevas se aceptan antes de aplicar (se guardan en el lote). Si el lote no lo
  // admite (con errores o ya aplicado), aceptar falla y lo que se comprueba es la respuesta de aplicar.
  const applyWith = async (
    actor: ImportActor,
    batchId: string,
    options: typeof accept & { acceptVehicles?: string[] },
  ): Promise<AppliedSummary> => {
    await as(actor, () => service.acceptLocations(actor, batchId, options.acceptLocations)).catch(
      () => undefined,
    );
    return as(actor, () => service.apply(actor, batchId, options));
  };

  it('prepara: el servicio, un ADMIN, un usuario con importacion.ejecutar sin costos y un vendedor', async () => {
    service = f.app.get(ImportBatchService);
    const [adminRole] = await f.q<{ id: string }>("select id from role where system_key = 'ADMIN'");
    admin = await actorOf((await f.createUser(adminRole!.id, null)).id);
    const [role] = await f.q<{ id: string }>(
      `insert into role (organization_id, name, scope)
       select organization_id, 'Importador sin costos', 'ORGANIZATION' from branch where id = $1
       returning id`,
      [SC1.id],
    );
    await f.q(
      "insert into role_permission (role_id, permission_key) values ($1, 'importacion.ejecutar')",
      [role!.id],
    );
    noCost = await actorOf((await f.createUser(role!.id, null)).id);
    seller = await actorOf((await f.createSeller()).id);
  });

  it('sin importacion.ejecutar: 403 al validar, resumir y aplicar', async () => {
    await expect(dryRun([product('X-1')], seller)).rejects.toMatchObject({ status: 403 });
    const batch = await dryRun([product('X-2')]);
    await expect(as(seller, () => service.summary(seller, batch.id))).rejects.toMatchObject({
      status: 403,
    });
    await expect(as(seller, () => service.apply(seller, batch.id, accept))).rejects.toMatchObject({
      status: 403,
    });
  });

  it('en seco: un lote con errores queda WITH_ERRORS, no se aplica, y el mismo archivo no entra dos veces', async () => {
    const rows = [product('E-1'), product('E-2', { unitCost: '0' })];
    const batch = await dryRun(rows);
    expect(batch).toMatchObject({ status: 'WITH_ERRORS', rowCount: 2, errorCount: 1 });
    expect(batch.issues.map((i) => [i.code, i.rowNumber])).toEqual([['INVALID_COST', 3]]);
    await expect(applyWith(admin, batch.id, accept)).rejects.toMatchObject({
      code: 'IMPORT_BATCH_HAS_ERRORS',
    });
    await expect(
      as(admin, () =>
        service.dryRun(admin, { bytes: csv(rows), fileName: 'otra-vez.csv', branchId: SC1.id }),
      ),
    ).rejects.toMatchObject({ code: 'IMPORT_FILE_DUPLICATE' });
    expect(await batchProducts(batch.id)).toEqual([]);
  });

  it('resumen: productos nuevos, unidades y total valorizado solo con producto.ver_costo; marcas y categorías nuevas', async () => {
    const batch = await dryRun([product('R-1'), product('R-2', { quantity: '2', unitCost: '10' })]);
    expect(batch).toMatchObject({
      status: 'VALIDATED',
      newBrands: [{ name: 'Marca Importada', rows: 2 }],
      newCategories: [{ name: 'Categoría Importada', rows: 2 }],
    });
    expect(await as(admin, () => service.summary(admin, batch.id))).toEqual({
      status: 'VALIDATED',
      newProducts: 2,
      existingProducts: 0,
      units: 7,
      // 5 × 12,50 + 2 × 10,00
      totalCost: '82.50',
      newBrands: [{ name: 'Marca Importada', rows: 2 }],
      newCategories: [{ name: 'Categoría Importada', rows: 2 }],
      newLocations: [{ name: 'IMP-1', rows: 2 }],
      newVehicles: [],
      canApply: true,
    });
    expect(await as(noCost, () => service.summary(noCost, batch.id))).not.toHaveProperty(
      'totalCost',
    );
  });

  it('resumen de un lote con errores: una cantidad o un costo ilegible cuenta como 0, sin 500', async () => {
    // Así llega una primera carga real (demo del piloto): «2,5» con coma y un costo en texto.
    const batch = await dryRun([
      product('E-1'),
      product('E-2', { quantity: '2,5' }),
      product('E-3', { quantity: '3', unitCost: 'a consultar' }),
    ]);
    expect(batch.status).toBe('WITH_ERRORS');
    expect(await as(admin, () => service.summary(admin, batch.id))).toMatchObject({
      status: 'WITH_ERRORS',
      newProducts: 3,
      units: 8,
      // Solo E-1: 5 × 12,50
      totalCost: '62.50',
      canApply: false,
    });
  });

  it('marcas o categorías nuevas sin aceptar: no se aplica nada', async () => {
    const batch = await dryRun([product('N-1')]);
    await expect(applyWith(admin, batch.id, { ...accept, acceptBrands: [] })).rejects.toMatchObject(
      { code: 'IMPORT_NEW_BRANDS_NOT_ACCEPTED' },
    );
    expect(await statusOf(batch.id)).toBe('VALIDATED');
    expect(await f.q("select 1 from brand where lower(name) = 'marca importada'")).toEqual([]);
  });

  it('en seco se listan las ubicaciones que se crearían; sin aceptarlas no se aplica nada', async () => {
    const [existing] = await f.q<{ code: string }>(
      "insert into location (organization_id, branch_id, code) select organization_id, id, 'L-EXISTE' from branch where id = $1 returning code",
      [SC1.id],
    );
    const batch = await dryRun([
      product('L-1', { ...NO_CATALOG, location: ' l-nueva ' }),
      product('L-2', { ...NO_CATALOG, location: 'L-NUEVA' }),
      product('L-3', { ...NO_CATALOG, location: 'l-otra' }),
      product('L-4', { ...NO_CATALOG, location: existing!.code.toLowerCase() }),
    ]);
    expect(batch.newLocations).toEqual([
      { name: 'L-NUEVA', rows: 2 },
      { name: 'L-OTRA', rows: 1 },
    ]);
    expect(await as(admin, () => service.summary(admin, batch.id))).toMatchObject({
      newLocations: batch.newLocations,
    });
    const onlyOne = { ...accept, acceptLocations: ['l-nueva'] };
    await expect(applyWith(admin, batch.id, onlyOne)).rejects.toMatchObject({
      code: 'IMPORT_NEW_LOCATIONS_NOT_ACCEPTED',
      status: 409,
    });
    expect(await statusOf(batch.id)).toBe('VALIDATED');
    expect(await batchProducts(batch.id)).toEqual([]);
    expect(
      await f.q(
        "select code from location where branch_id = $1 and code in ('L-NUEVA', 'L-OTRA')",
        [SC1.id],
      ),
    ).toEqual([]);

    const all = { ...accept, acceptLocations: ['L-NUEVA', 'l-otra'] };
    expect(await applyWith(admin, batch.id, all)).toMatchObject({
      createdProducts: 4,
    });
    expect(
      (
        await f.q<{ code: string }>(
          "select code from location where branch_id = $1 and code like 'L-%' order by code",
          [SC1.id],
        )
      ).map((r) => r.code),
    ).toEqual(['L-EXISTE', 'L-NUEVA', 'L-OTRA']);
  });

  it('una falla a mitad de la aplicación no deja nada escrito, y el lote se puede aplicar después', async () => {
    const batch = await dryRun([product('F-1'), product('F-2'), product('F-3')]);
    // Bloques de una fila: el kardex falla en el segundo, cuando el primero ya escribió producto y
    // movimiento.
    const stock = f.app.get(StockService);
    const real = stock.recordInitialStock.bind(stock);
    let calls = 0;
    const spy = vi.spyOn(stock, 'recordInitialStock').mockImplementation((tx, input) => {
      if (++calls === 2) throw new Error('falla provocada a mitad del lote');
      return real(tx, input);
    });
    service.applyChunkSize = 1;
    try {
      await expect(applyWith(admin, batch.id, accept)).rejects.toThrow(
        'falla provocada a mitad del lote',
      );
    } finally {
      spy.mockRestore();
      service.applyChunkSize = IMPORT_APPLY_CHUNK;
    }
    expect(calls).toBe(2);
    expect(await statusOf(batch.id)).toBe('VALIDATED');
    expect(await batchProducts(batch.id)).toEqual([]);
    expect(await kardex(batch.id)).toEqual([]);
    expect(await appliedAudits(batch.id)).toEqual([]);
    expect(await f.q("select 1 from product where sku in ('F-1', 'F-2', 'F-3')")).toEqual([]);
    expect(await f.q("select 1 from brand where lower(name) = 'marca importada'")).toEqual([]);

    const applied = await applyWith(admin, batch.id, accept);
    expect(applied).toEqual({ createdProducts: 3, skippedRows: 0, units: 15, movements: 3 });
  });

  it('aplicar el mismo lote dos veces a la vez: una gana, la otra recibe IMPORT_BATCH_APPLIED', async () => {
    const batch = await dryRun([product('D-1'), product('D-2')]);
    const results = await Promise.allSettled([
      applyWith(admin, batch.id, accept),
      applyWith(admin, batch.id, accept),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'IMPORT_BATCH_APPLIED',
      status: 409,
    });
    expect(await batchProducts(batch.id)).toHaveLength(2);
    expect(await kardex(batch.id)).toHaveLength(2);
    expect(await appliedAudits(batch.id)).toHaveLength(1);
    // Y otra vez, en serie.
    await expect(applyWith(admin, batch.id, accept)).rejects.toMatchObject({
      code: 'IMPORT_BATCH_APPLIED',
    });
  });

  it('el saldo es la suma de los movimientos: INITIAL_STOCK con costo, ubicación, motivo y usuario; cantidad 0 asigna ubicación sin movimiento', async () => {
    const batch = await dryRun([
      product('S-1', { quantity: '3', unitCost: '4.56', location: ' s-1 ', oem: '90915-YZZE1' }),
      {
        ...product('S-2', { quantity: '0', location: 'S-2' }),
        internalCode: undefined,
        supplierCode: 'PRV-9',
      },
      product('S-3', { quantity: '7', unitCost: '100', location: 'S-1' }),
    ]);
    expect(batch.status).toBe('VALIDATED');
    expect(await applyWith(admin, batch.id, accept)).toEqual({
      createdProducts: 3,
      skippedRows: 0,
      units: 10,
      movements: 2,
    });
    const products = await batchProducts(batch.id);
    expect(products.map((p) => [p.sku, p.price_status])).toEqual([
      ['S-1', 'PRICE_PENDING'],
      [expect.stringMatching(/^SIS-\d{7}$/), 'PRICE_PENDING'],
      ['S-3', 'PRICE_PENDING'],
    ]);
    // Quien aplicó el lote queda como creador de cada producto (migración 0028).
    const creators = await f.q<{ created_by: string | null; applied_by: string }>(
      `select p.created_by, b.applied_by_user_id as applied_by
       from import_batch_row r join product p on p.id = r.product_id
       join import_batch b on b.id = r.batch_id where r.batch_id = $1`,
      [batch.id],
    );
    expect(creators).toHaveLength(3);
    for (const c of creators) expect(c.created_by).toBe(c.applied_by);
    const moves = await kardex(batch.id);
    expect(moves.map((m) => [m.type, m.quantity, m.unit_cost, m.code])).toEqual([
      ['INITIAL_STOCK', '3.000', '4.560000', 'S-1'],
      ['INITIAL_STOCK', '7.000', '100.000000', 'S-1'],
    ]);
    const [movement] = await f.q<{ reason: string; user_id: string }>(
      'select reason, user_id from stock_movement where reference_id = $1 limit 1',
      [batch.id],
    );
    expect(movement).toEqual({
      reason: 'Inventario inicial: importación de ' + `lote-${run}.csv`,
      user_id: admin.account.id,
    });
    for (const p of products) {
      const [balance] = await f.q<{ stock: string | null; total: string | null }>(
        `select (select sum(quantity)::text from stock_balance where product_id = $1 and branch_id = $2) as stock,
                (select sum(quantity)::text from stock_movement where product_id = $1 and branch_id = $2) as total`,
        [p.id, SC1.id],
      );
      expect(balance!.stock ?? '0', p.sku).toBe(balance!.total ?? '0');
    }
    // La de cantidad 0 tiene su ubicación y ningún movimiento.
    const [placed] = await f.q<{ code: string }>(
      `select l.code from product_branch pb join location l on l.id = pb.location_id
       where pb.product_id = $1 and pb.branch_id = $2`,
      [products[1]!.id, SC1.id],
    );
    expect(placed!.code).toBe('S-2');
    // Una sola auditoría por lote, con el conteo y sin costos.
    expect(await appliedAudits(batch.id)).toEqual([
      {
        after: {
          fileName: `lote-${run}.csv`,
          status: 'APPLIED',
          rowCount: 3,
          createdProducts: 3,
          skippedRows: 0,
          units: 10,
          movements: 2,
        },
      },
    ]);
    expect(
      await f.q(
        "select 1 from audit_event where action = 'product.created' and entity_id = any($1::text[])",
        [products.map((p) => p.id)],
      ),
    ).toEqual([]);
  });

  it('un código interno que ya existe no crea producto ni stock; un OEM que ya existe sin código interno es posible duplicado', async () => {
    const batch = await dryRun([
      product('S-1', { name: 'Otra vez S-1' }),
      { ...product('S-9'), internalCode: undefined, oem: '90915 YZZE1' },
    ]);
    expect(batch.issues.map((i) => [i.severity, i.code, i.rowNumber])).toEqual([
      ['WARNING', 'EXISTING_PRODUCT', 2],
      ['WARNING', 'POSSIBLE_DUPLICATE', 3],
    ]);
    expect(batch.status).toBe('VALIDATED');
    expect(await applyWith(admin, batch.id, accept)).toEqual({
      createdProducts: 1,
      skippedRows: 1,
      units: 5,
      movements: 1,
    });
    expect(await f.q("select 1 from product where name = 'Otra vez S-1'")).toEqual([]);
  });

  // PD-14: hoja Compatibilidad. Un vehículo que no existe se lista y aplicar exige aceptarlo.
  it('compatibilidad: lista los vehículos nuevos, exige aceptarlos y los vincula a los productos creados', async () => {
    const workbook = (products: Row[], fits: (string | number | null)[][]) =>
      buildXlsx([
        {
          name: 'Productos',
          rows: [
            PRODUCT_COLUMNS.map((c) => c.header),
            ...products.map((r) => PRODUCT_COLUMNS.map((c) => r[c.key] ?? null)),
          ],
        },
        { name: 'Compatibilidad', rows: [COMPATIBILITY_COLUMNS.map((c) => c.header), ...fits] },
      ]);
    const upload = (bytes: Uint8Array) =>
      as(admin, () =>
        service.dryRun(admin, { bytes, fileName: `compat-${++run}.xlsx`, branchId: SC1.id }),
      );
    const batch = await upload(
      workbook(
        [product('VH-1', NO_CATALOG), product('VH-2', { ...NO_CATALOG, oem: 'OEM-VH-2' })],
        [
          ['VH-1', 'Toyota', 'Corolla', 2008, 2013, 'Motor 1.8'],
          ['vh 1', 'TOYOTA', 'corolla', 2008, 2013, null],
          ['OEM-VH-2', 'Toyota', 'Hilux', 2016, null, null],
        ],
      ),
    );
    expect(batch).toMatchObject({
      status: 'VALIDATED',
      errorCount: 0,
      newVehicles: [
        { name: 'Toyota Corolla 2008-2013', rows: 1 },
        { name: 'Toyota Hilux 2016', rows: 1 },
      ],
    });
    expect(await as(admin, () => service.summary(admin, batch.id))).toMatchObject({
      newVehicles: batch.newVehicles,
    });

    await expect(
      applyWith(admin, batch.id, { ...accept, acceptVehicles: ['Toyota Corolla 2008-2013'] }),
    ).rejects.toMatchObject({ code: 'IMPORT_NEW_VEHICLES_NOT_ACCEPTED', status: 409 });
    expect(await batchProducts(batch.id)).toEqual([]);
    expect(await f.q("select 1 from vehicle where model = 'Corolla'")).toEqual([]);

    await applyWith(admin, batch.id, {
      ...accept,
      acceptVehicles: ['toyota corolla 2008-2013', 'Toyota  Hilux 2016'],
    });
    const linked = await f.q<{ sku: string; vehicle: string; years: string; notes: string | null }>(
      `select p.sku, v.make || ' ' || v.model || ' ' || v.generation as vehicle,
              v.year_from || '-' || v.year_to as years, pc.notes
       from product_compatibility pc join product p on p.id = pc.product_id
       join vehicle v on v.id = pc.vehicle_id
       join import_batch_row r on r.product_id = p.id
       where r.batch_id = $1 order by p.sku`,
      [batch.id],
    );
    expect(linked).toEqual([
      { sku: 'VH-1', vehicle: 'Toyota Corolla 2008-2013', years: '2008-2013', notes: 'Motor 1.8' },
      { sku: 'VH-2', vehicle: 'Toyota Hilux 2016', years: '2016-2016', notes: null },
    ]);

    // Otro lote con el mismo vehículo: ya existe, no hay nada que aceptar.
    const again = await upload(
      workbook([product('VH-3', NO_CATALOG)], [['VH-3', 'toyota', 'COROLLA', 2008, 2013, null]]),
    );
    expect(again.newVehicles).toEqual([]);
    await applyWith(admin, again.id, accept);

    // Un producto que ya existe se omite, y sus vehículos no se cargan: el reporte lo avisa.
    const existing = await upload(
      workbook([product('VH-1', NO_CATALOG)], [['VH-1', 'Toyota', 'Hilux', 2005, 2015, null]]),
    );
    expect(existing.newVehicles).toEqual([]);
    expect(existing.issues.map((i) => i.code)).toEqual([
      'EXISTING_PRODUCT',
      'COMPATIBILITY_NOT_IMPORTED',
    ]);
    expect(
      await f.q<{ n: string }>(
        "select count(*)::text as n from vehicle where lower(model) = 'corolla'",
      ),
    ).toEqual([{ n: '1' }]);
  });

  it('la base no deja borrar lotes ni editar incidencias a la aplicación (app_rw)', async () => {
    const grants = await f.q<{ table_name: string; privilege_type: string }>(
      `select table_name, privilege_type from information_schema.role_table_grants
       where grantee = 'app_rw' and table_name in ('import_batch', 'import_batch_row', 'import_row_issue')
         and privilege_type in ('DELETE', 'UPDATE') order by 1, 2`,
    );
    expect(grants).toEqual([
      { table_name: 'import_batch', privilege_type: 'UPDATE' },
      { table_name: 'import_batch_row', privilege_type: 'UPDATE' },
    ]);
  });
});
