// Aplicación del lote por bloques (IMP-17): productos, códigos, ubicaciones y stock inicial se
// escriben de a bloques dentro de la misma transacción. Lo que se comprueba aquí:
// - el estado que queda es el mismo que deja el camino fila por fila del kardex (compra o ajuste);
// - un bloque que falla no deja nada escrito, tampoco los bloques anteriores;
// - el camino en bloque solo acepta productos sin historia en la sucursal;
// - una categoría con un atributo obligatorio sigue rechazando el alta, como en el alta de a uno.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATABASE } from '../../infra/database/index.js';
import { requestContext } from '../../infra/http/index.js';
import { ProductsService } from '../catalog/index.js';
import { StockService } from '../inventory/index.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import type { Database } from '@sisrep/db';
import { PRODUCT_COLUMNS } from './internal/columns.js';
import { type ImportActor, ImportBatchService } from './internal/import-batch.service.js';

type Row = Partial<Record<(typeof PRODUCT_COLUMNS)[number]['key'], string | undefined>>;

const csv = (rows: Row[]) =>
  utf8(
    [
      csvLine(PRODUCT_COLUMNS.map((c) => c.header)),
      ...rows.map((r) => csvLine(PRODUCT_COLUMNS.map((c) => r[c.key] ?? ''))),
    ].join('\n'),
  );

const as = <T>(actor: ImportActor, fn: () => Promise<T>) =>
  requestContext.run(
    {
      requestId: `test-bloques-${Math.random()}`,
      ip: null,
      userAgent: null,
      organizationId: actor.account.organizationId,
      actorUserId: actor.account.id,
    },
    fn,
  );

interface CostState {
  average_cost: string | null;
  previous_average: string | null;
  new_average: string;
  quantity_in: string;
  unit_cost_in: string;
  stock_before: string;
  history_points_to_movement: boolean;
  movement_location: string;
  assigned_location: string;
  balance: string;
  movements_total: string;
}

describe('importador: aplicación por bloques', () => {
  const f = useIdorFixture();
  let service: ImportBatchService;
  let stock: StockService;
  let products: ProductsService;
  let db: Database;
  let admin: ImportActor;
  let run = 0;
  const defaultChunk = () => service.applyChunkSize;
  let originalChunk = 0;

  afterEach(() => {
    if (service && originalChunk > 0) service.applyChunkSize = originalChunk;
    vi.restoreAllMocks();
  });

  const dryRun = (rows: Row[]) =>
    as(admin, () =>
      service.dryRun(admin, {
        bytes: csv(rows),
        fileName: `bloques-${++run}.csv`,
        branchId: SC1.id,
      }),
    );
  const applyAll = async (batchId: string, locations: string[]) => {
    await as(admin, () => service.acceptLocations(admin, batchId, locations));
    return as(admin, () =>
      service.apply(admin, batchId, { acceptBrands: [], acceptCategories: [] }),
    );
  };
  const costState = async (productId: string): Promise<CostState | undefined> =>
    (
      await f.q<CostState>(
        `select pc.average_cost::text as average_cost,
                h.previous_average::text as previous_average, h.new_average::text as new_average,
                h.quantity_in::text as quantity_in, h.unit_cost_in::text as unit_cost_in,
                h.stock_before::text as stock_before, h.movement_id = m.id as history_points_to_movement,
                lm.code as movement_location, la.code as assigned_location,
                (select sum(quantity)::text from stock_balance
                  where product_id = $1 and branch_id = $2) as balance,
                (select sum(quantity)::text from stock_movement
                  where product_id = $1 and branch_id = $2) as movements_total
         from product_cost pc
         join cost_history h on h.product_id = pc.product_id and h.branch_id = pc.branch_id
         join stock_movement m on m.product_id = pc.product_id and m.branch_id = pc.branch_id
         join location lm on lm.id = m.location_id
         join product_branch pb on pb.product_id = pc.product_id and pb.branch_id = pc.branch_id
         join location la on la.id = pb.location_id
         where pc.product_id = $1 and pc.branch_id = $2`,
        [productId, SC1.id],
      )
    )[0];
  const batchProducts = (batchId: string) =>
    f.q<{ id: string; sku: string; row_number: number }>(
      `select p.id, p.sku, r.row_number from import_batch_row r join product p on p.id = r.product_id
       where r.batch_id = $1 order by r.row_number`,
      [batchId],
    );

  it('prepara: servicios y un ADMIN', async () => {
    service = f.app.get(ImportBatchService);
    stock = f.app.get(StockService);
    products = f.app.get(ProductsService);
    db = f.app.get(DATABASE);
    originalChunk = defaultChunk();
    expect(originalChunk).toBe(1000);
    const [role] = await f.q<{ id: string }>("select id from role where system_key = 'ADMIN'");
    const user = await f.createUser(role!.id, null);
    const [org] = await f.q<{ organization_id: string }>(
      'select organization_id from app_user where id = $1',
      [user.id],
    );
    admin = { account: { id: user.id, organizationId: org!.organization_id } };
  });

  it('cinco filas en bloques de dos dejan lo mismo que el camino fila por fila del kardex', async () => {
    service.applyChunkSize = 2;
    const rows: Row[] = [
      {
        internalCode: 'BQ-1',
        oem: 'OEM-BQ-1',
        supplierCode: 'PRV-BQ-1',
        quantity: '3',
        unitCost: '4.56',
      },
      { internalCode: 'BQ-2', quantity: '0', unitCost: '10' },
      { internalCode: undefined, oem: 'OEM-BQ-3', quantity: '7', unitCost: '12.3456' },
      { internalCode: 'BQ-4', quantity: '1', unitCost: '0.0001' },
      { internalCode: 'BQ-5', quantity: '9', unitCost: '250', location: 'bq-b' },
    ].map((r, i) => ({
      name: `Repuesto en bloque ${i + 1}`,
      location: 'bq-a',
      currency: 'BOB',
      ...r,
    }));
    const batch = await dryRun(rows);
    expect(batch.status).toBe('VALIDATED');
    expect(await applyAll(batch.id, ['BQ-A', 'BQ-B'])).toEqual({
      createdProducts: 5,
      skippedRows: 0,
      units: 20,
      movements: 4,
    });

    // Cada fila tiene su producto, en el orden del archivo; sin código interno, SKU generado.
    const created = await batchProducts(batch.id);
    expect(created.map((p) => p.sku)).toEqual([
      'BQ-1',
      'BQ-2',
      expect.stringMatching(/^SIS-\d{7}$/),
      'BQ-4',
      'BQ-5',
    ]);
    const codes = await f.q<{ type: string; code: string }>(
      `select type::text as type, code from product_code where product_id = $1 order by type`,
      [created[0]!.id],
    );
    expect(codes).toEqual([
      { type: 'INTERNAL', code: 'BQ-1' },
      { type: 'OEM', code: 'OEM-BQ-1' },
      { type: 'SUPPLIER', code: 'PRV-BQ-1' },
    ]);

    // Referencia: el mismo alta por el camino de a uno (producto y movimiento del kardex).
    const reference = async (sku: string, quantity: string, unitCost: string, place: string) => {
      const record = await as(admin, () =>
        db.transaction(async (tx) => {
          const p = await products.createIn(
            tx,
            { organizationId: admin.account.organizationId, canEditMargins: false },
            { sku, name: `Referencia ${sku}`, locations: [{ branchId: SC1.id, location: place }] },
            { audit: false },
          );
          await stock.recordMovement(tx, {
            organizationId: admin.account.organizationId,
            branchId: SC1.id,
            productId: p.id,
            type: 'INITIAL_STOCK',
            quantity,
            unitCost,
            location: place,
            reason: 'Referencia del test',
            userId: admin.account.id,
          });
          return p;
        }),
      );
      return costState(record.id);
    };
    const expected = [
      ['REF-BQ-1', '3', '4.56', 'BQ-A', 0],
      ['REF-BQ-3', '7', '12.3456', 'BQ-A', 2],
      ['REF-BQ-4', '1', '0.0001', 'BQ-A', 3],
      ['REF-BQ-5', '9', '250', 'BQ-B', 4],
    ] as const;
    for (const [sku, quantity, unitCost, place, index] of expected) {
      const fromBatch = await costState(created[index]!.id);
      expect(fromBatch, sku).toBeDefined();
      expect(fromBatch, sku).toEqual(await reference(sku, quantity, unitCost, place));
      expect(fromBatch!.balance).toBe(fromBatch!.movements_total);
    }

    // Cantidad 0: ubicación asignada, sin costo, sin historial y sin movimiento (como antes).
    const zero = created[1]!.id;
    expect(await f.q('select 1 from product_cost where product_id = $1', [zero])).toEqual([]);
    expect(await f.q('select 1 from stock_movement where product_id = $1', [zero])).toEqual([]);
    const [placed] = await f.q<{ code: string }>(
      `select l.code from product_branch pb join location l on l.id = pb.location_id
       where pb.product_id = $1`,
      [zero],
    );
    expect(placed!.code).toBe('BQ-A');
  });

  it('una falla en el segundo bloque no deja nada escrito, tampoco el primero', async () => {
    service.applyChunkSize = 2;
    const rows: Row[] = [1, 2, 3, 4].map((i) => ({
      internalCode: `BF-${i}`,
      name: `Repuesto que falla ${i}`,
      location: 'bf-1',
      quantity: '2',
      unitCost: '5',
      currency: 'BOB',
    }));
    const batch = await dryRun(rows);
    const real = stock.recordInitialStock.bind(stock);
    let calls = 0;
    vi.spyOn(stock, 'recordInitialStock').mockImplementation((tx, input) => {
      if (++calls === 2) throw new Error('falla provocada en el segundo bloque');
      return real(tx, input);
    });
    await expect(applyAll(batch.id, ['BF-1'])).rejects.toThrow(
      'falla provocada en el segundo bloque',
    );
    expect(calls).toBe(2);
    vi.restoreAllMocks();
    expect(await f.q("select 1 from product where sku like 'BF-%'")).toEqual([]);
    expect(await f.q('select 1 from stock_movement where reference_id = $1', [batch.id])).toEqual(
      [],
    );
    expect(await f.q("select 1 from location where code = 'BF-1'")).toEqual([]);
    expect(
      await f.q('select 1 from import_batch_row where batch_id = $1 and product_id is not null', [
        batch.id,
      ]),
    ).toEqual([]);

    // Sin la falla, el mismo lote se aplica entero.
    expect(await applyAll(batch.id, ['BF-1'])).toMatchObject({ createdProducts: 4, movements: 4 });
  });

  it('el stock inicial en bloque rechaza un producto con historia en la sucursal, otra ubicación o cantidad no positiva', async () => {
    const org = admin.account.organizationId;
    const base = {
      organizationId: org,
      branchId: SC1.id,
      userId: admin.account.id,
      reason: 'Stock inicial de prueba',
      referenceType: 'test',
      referenceId: null,
    };
    const fresh = async (sku: string) =>
      as(admin, () =>
        products.create(
          { organizationId: org, canEditMargins: false },
          { sku, name: `Bloque ${sku}`, locations: [{ branchId: SC1.id, location: 'BR-1' }] },
        ),
      );
    const used = await fresh('BR-USADO');
    await db.transaction((tx) =>
      stock.recordMovement(tx, {
        ...base,
        productId: used.id,
        type: 'PURCHASE_ENTRY',
        quantity: '1',
        unitCost: '3',
        location: 'BR-1',
      }),
    );
    const other = await fresh('BR-NUEVO');
    const attempt = (items: Parameters<StockService['recordInitialStock']>[1]['items']) =>
      db.transaction((tx) => stock.recordInitialStock(tx, { ...base, items }));

    await expect(
      attempt([
        { productId: other.id, quantity: '1', unitCost: '2', location: 'BR-1' },
        { productId: used.id, quantity: '1', unitCost: '2', location: 'BR-1' },
      ]),
    ).rejects.toMatchObject({ code: 'INITIAL_STOCK_NOT_NEW', status: 409 });
    await expect(
      attempt([{ productId: other.id, quantity: '1', unitCost: '2', location: 'BR-2' }]),
    ).rejects.toMatchObject({ code: 'LOCATION_MISMATCH', status: 409 });
    await expect(
      attempt([{ productId: other.id, quantity: '0', unitCost: '2', location: 'BR-1' }]),
    ).rejects.toMatchObject({ code: 'INVALID_QUANTITY', status: 422 });
    await expect(
      attempt([
        { productId: other.id, quantity: '1', unitCost: '2', location: 'BR-1' },
        { productId: other.id, quantity: '1', unitCost: '2', location: 'BR-1' },
      ]),
    ).rejects.toMatchObject({ code: 'INITIAL_STOCK_NOT_NEW', status: 409 });
    // Nada de lo rechazado quedó escrito.
    expect(await f.q('select 1 from stock_movement where product_id = $1', [other.id])).toEqual([]);
    expect(await f.q('select 1 from product_cost where product_id = $1', [other.id])).toEqual([]);
  });

  it('una categoría con un atributo obligatorio rechaza el lote, como el alta de a uno', async () => {
    const org = admin.account.organizationId;
    const [cat] = await f.q<{ id: string }>(
      "insert into category (organization_id, name) values ($1, 'Con atributo obligatorio') returning id",
      [org],
    );
    const [attr] = await f.q<{ id: string }>(
      `insert into attribute_definition (organization_id, key, label, data_type, required)
       values ($1, 'medida_bloque', 'Medida', 'TEXT', true) returning id`,
      [org],
    );
    await f.q(
      `insert into attribute_definition_category (organization_id, attribute_definition_id, category_id)
       values ($1, $2, $3)`,
      [org, attr!.id, cat!.id],
    );
    const batch = await dryRun([
      {
        internalCode: 'BA-1',
        name: 'Sin el atributo obligatorio',
        category: 'Con atributo obligatorio',
        location: 'ba-1',
        quantity: '1',
        unitCost: '1',
        currency: 'BOB',
      },
    ]);
    await expect(applyAll(batch.id, ['BA-1'])).rejects.toMatchObject({ status: 422 });
    expect(await f.q("select 1 from product where sku = 'BA-1'")).toEqual([]);
  });
});
