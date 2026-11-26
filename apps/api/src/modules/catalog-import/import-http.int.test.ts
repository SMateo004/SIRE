// Importador por HTTP (IMP-18 a IMP-27): subir el archivo (borrador), consultar el lote y sus
// incidencias, aceptar ubicaciones, aplicar y revertir. Permisos, auditoría y kardex contra la API
// real y PostgreSQL. La reversión no borra nada: anula los movimientos con su inverso.
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import { PRODUCT_COLUMNS } from './internal/columns.js';

/** Lo que se espera a que un trabajo de importación llegue a un estado (testTimeout es 120 s). */
const JOB_WAIT_MS = 60_000;

type Row = Partial<Record<(typeof PRODUCT_COLUMNS)[number]['key'], string | undefined>>;

const csv = (rows: Row[]) =>
  Buffer.from(
    utf8(
      [
        csvLine(PRODUCT_COLUMNS.map((c) => c.header)),
        ...rows.map((r) => csvLine(PRODUCT_COLUMNS.map((c) => r[c.key] ?? ''))),
      ].join('\n'),
    ),
  );
const product = (code: string, extra: Row = {}): Row => ({
  internalCode: code,
  name: `Repuesto ${code}`,
  location: 'http-1',
  quantity: '4',
  unitCost: '10',
  currency: 'BOB',
  ...extra,
});

interface Batch {
  id: string;
  status: string;
  rowCount: number;
  errorCount: number;
  warningCount: number;
  newLocations: { name: string; rows: number }[];
  acceptedLocations: string[];
  summary: { newProducts: number; units: number; totalCost?: string; canApply: boolean };
}
interface IssuesPage {
  items: {
    rowNumber: number;
    field: string | null;
    severity: string;
    code: string;
    message: string;
  }[];
  total: number;
}

describe('importador por HTTP: borrador, aplicación y reversión', () => {
  const f = useIdorFixture();
  let admin: string;
  let importer: string;
  let seller: string;
  let applied: Batch;

  const upload = (
    token: string,
    body: Buffer,
    query = `?archivo=lote.csv&branchId=${SC1.id}`,
    type = 'text/csv',
  ) =>
    f.app.inject({
      method: 'POST',
      url: `/api/v1/importaciones${query}`,
      headers: { authorization: `Bearer ${token}`, 'content-type': type },
      payload: body,
    });
  const audits = (action: string, entityId: string) =>
    f.q<{ reason: string | null; after: Record<string, unknown> | null }>(
      'select reason, after from audit_event where action = $1 and entity_id = $2 order by occurred_at',
      [action, entityId],
    );
  const kardexOf = (sku: string) =>
    f.q<{ type: string; quantity: string }>(
      `select m.type::text as type, m.quantity::text as quantity
       from stock_movement m join product p on p.id = m.product_id
       where p.sku = $1 order by m.created_at`,
      [sku],
    );
  // Aplicar responde 202 y corre en segundo plano (MW-20): se espera a que el trabajo termine.
  const applyAndWait = async (id: string, token: string) => {
    const res = await f.request('POST', `/api/v1/importaciones/${id}/aplicar`, token, {
      acceptBrands: [],
      acceptCategories: [],
    });
    if (res.statusCode !== 202) return res;
    // Con plazo y no con vueltas contadas: en CI, con otros archivos en paralelo, cada consulta tarda más.
    for (const deadline = Date.now() + JOB_WAIT_MS; Date.now() < deadline;) {
      const job = await f.get(`/api/v1/importaciones/${id}/aplicacion`, token);
      if (['SUCCEEDED', 'FAILED'].includes(job.json<{ status: string }>().status)) return job;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('La aplicación no terminó');
  };
  // Revertir también responde 202 (MW-21): se espera el trabajo de la reversión.
  const revertAndWait = async (id: string, reason: string) => {
    const res = await f.request('POST', `/api/v1/importaciones/${id}/revertir`, admin, { reason });
    if (res.statusCode !== 202) return res;
    // Con plazo y no con vueltas contadas: en CI, con otros archivos en paralelo, cada consulta tarda más.
    for (const deadline = Date.now() + JOB_WAIT_MS; Date.now() < deadline;) {
      const job = await f.get(`/api/v1/importaciones/${id}/reversion`, admin);
      if (['SUCCEEDED', 'FAILED'].includes(job.json<{ status: string }>().status)) return job;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('La reversión no terminó');
  };
  const stockOf = async (sku: string) => {
    const [row] = await f.q<{ stock: string | null; total: string | null }>(
      `select (select sum(b.quantity)::text from stock_balance b where b.product_id = p.id) as stock,
              (select sum(m.quantity)::text from stock_movement m where m.product_id = p.id) as total
       from product p where p.sku = $1`,
      [sku],
    );
    return row!;
  };

  it('prepara: un ADMIN, un usuario con solo importacion.ejecutar y un vendedor', async () => {
    const token = await f.adminToken();
    const res = await f.request('POST', '/api/v1/auth/active-branch', token, {
      branchCode: SC1.code,
    });
    admin = res.json<{ accessToken: string }>().accessToken;
    const [role] = await f.q<{ id: string }>(
      `insert into role (organization_id, name, scope)
       select organization_id, 'Solo importa', 'ORGANIZATION' from branch where id = $1 returning id`,
      [SC1.id],
    );
    await f.q(
      "insert into role_permission (role_id, permission_key) values ($1, 'importacion.ejecutar')",
      [role!.id],
    );
    importer = (await f.login((await f.createUser(role!.id, null)).username)).token;
    seller = (await f.login((await f.createSeller()).username)).token;
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
  });

  it('subir: sin importacion.ejecutar 403; otro tipo de contenido 415; archivo ilegible 422 con su código', async () => {
    expect((await upload(seller, csv([product('H-0')]))).statusCode).toBe(403);
    const json = await f.app.inject({
      method: 'POST',
      url: `/api/v1/importaciones?archivo=x.csv&branchId=${SC1.id}`,
      headers: { authorization: `Bearer ${admin}` },
      payload: { a: 1 },
    });
    expect(json.statusCode).toBe(415);
    const bad = await upload(
      admin,
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]),
    );
    expect(bad.statusCode, bad.body).toBe(422);
    expect(f.errorShape(bad).code).toBe('PROTECTED_FILE');
    expect((await upload(admin, csv([product('H-0')]), '?branchId=' + SC1.id)).statusCode).toBe(
      422,
    );
  });

  it('subir: más de 20 MB se rechaza con 413 antes de leer el archivo', async () => {
    const res = await upload(admin, Buffer.alloc(20 * 1024 * 1024 + 1, 0x41));
    expect(res.statusCode).toBe(413);
  });

  it('subir: crea el borrador, lo audita y el mismo archivo no entra dos veces', async () => {
    const body = csv([
      product('H-1'),
      product('H-2', { quantity: '2' }),
      product('H-3', { unitCost: '0' }),
    ]);
    const res = await upload(importer, body);
    expect(res.statusCode, res.body).toBe(201);
    const batch = res.json<Batch>();
    expect(batch).toMatchObject({ status: 'WITH_ERRORS', rowCount: 3, errorCount: 1 });
    expect(await audits('import.uploaded', batch.id)).toEqual([
      {
        reason: null,
        after: {
          fileName: 'lote.csv',
          status: 'WITH_ERRORS',
          rowCount: 3,
          errorCount: 1,
          warningCount: 0,
        },
      },
    ]);
    const again = await upload(importer, body);
    expect(again.statusCode).toBe(409);
    expect(f.errorShape(again).code).toBe('IMPORT_FILE_DUPLICATE');
  });

  it('consultar: el lote con su resumen (el total valorizado solo con producto.ver_costo) y las incidencias paginadas', async () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      product(`P-${i}`, i % 2 ? { unitCost: '0' } : {}),
    );
    const created = (await upload(admin, csv(rows))).json<Batch>();
    const byAdmin = await f.get(`/api/v1/importaciones/${created.id}`, admin);
    expect(byAdmin.statusCode, byAdmin.body).toBe(200);
    expect(byAdmin.json<Batch>().summary).toMatchObject({
      newProducts: 30,
      units: 120,
      totalCost: '600.00',
      canApply: false,
    });
    const byImporter = await f.get(`/api/v1/importaciones/${created.id}`, importer);
    expect(byImporter.json<Batch>().summary).not.toHaveProperty('totalCost');
    expect((await f.get(`/api/v1/importaciones/${created.id}`, seller)).statusCode).toBe(403);
    expect((await f.get(`/api/v1/importaciones/${crypto.randomUUID()}`, admin)).statusCode).toBe(
      404,
    );

    const page1 = await f.get(
      `/api/v1/importaciones/${created.id}/incidencias?severidad=ERROR&limite=10`,
      admin,
    );
    expect(page1.statusCode, page1.body).toBe(200);
    const p1 = page1.json<IssuesPage>();
    expect(p1.total).toBe(15);
    expect(p1.items).toHaveLength(10);
    expect(p1.items[0]).toMatchObject({
      rowNumber: 3,
      field: 'unitCost',
      severity: 'ERROR',
      code: 'INVALID_COST',
    });
    const page2 = (
      await f.get(
        `/api/v1/importaciones/${created.id}/incidencias?severidad=ERROR&limite=10&desde=10`,
        admin,
      )
    ).json<IssuesPage>();
    expect(page2.items).toHaveLength(5);
    expect(
      (await f.get(`/api/v1/importaciones/${created.id}/incidencias?severidad=OTRA`, admin))
        .statusCode,
    ).toBe(422);

    const list = await f.get('/api/v1/importaciones', importer);
    expect(list.statusCode).toBe(200);
    expect(list.json<{ id: string }[]>().map((b) => b.id)).toContain(created.id);
  });

  it('aplicar exige las ubicaciones nuevas aceptadas antes; aceptar y aplicar se auditan', async () => {
    const res = await upload(
      importer,
      csv([
        product('A-1', { location: 'ap-1' }),
        product('A-2', { location: 'ap-2', quantity: '0' }),
      ]),
    );
    const batch = res.json<Batch>();
    expect(batch.newLocations).toEqual([
      { name: 'AP-1', rows: 1 },
      { name: 'AP-2', rows: 1 },
    ]);
    const apply = () =>
      f.request('POST', `/api/v1/importaciones/${batch.id}/aplicar`, importer, {
        acceptBrands: [],
        acceptCategories: [],
      });
    const early = await apply();
    expect(early.statusCode).toBe(409);
    expect(f.errorShape(early).code).toBe('IMPORT_NEW_LOCATIONS_NOT_ACCEPTED');

    const accepted = await f.request(
      'POST',
      `/api/v1/importaciones/${batch.id}/ubicaciones`,
      importer,
      {
        locations: ['ap-1', 'AP-2'],
      },
    );
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json<Batch>().acceptedLocations).toEqual(['AP-1', 'AP-2']);
    expect(await audits('import.locations_accepted', batch.id)).toEqual([
      { reason: null, after: { acceptedLocations: ['AP-1', 'AP-2'] } },
    ]);

    const done = await applyAndWait(batch.id, importer);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({
      status: 'SUCCEEDED',
      summary: { createdProducts: 2, skippedRows: 0, units: 4, movements: 1 },
    });
    expect(await audits('import.applied', batch.id)).toHaveLength(1);
    expect((await apply()).statusCode).toBe(409);
    const late = await f.request(
      'POST',
      `/api/v1/importaciones/${batch.id}/ubicaciones`,
      importer,
      { locations: ['x'] },
    );
    expect(late.statusCode).toBe(409);
    applied = (await f.get(`/api/v1/importaciones/${batch.id}`, importer)).json<Batch>();
    expect(applied.status).toBe('APPLIED');
  });

  it('revertir: solo con importacion.revertir (ADMIN) y con motivo', async () => {
    const url = `/api/v1/importaciones/${applied.id}/revertir`;
    expect((await f.request('POST', url, importer, { reason: 'x' })).statusCode).toBe(403);
    expect((await f.request('POST', url, admin, {})).statusCode).toBe(422);
    const [role] = await f.q<{ n: string }>(
      `select count(*)::text as n from role_permission rp join role r on r.id = rp.role_id
       where rp.permission_key = 'importacion.revertir' and r.system_key is distinct from 'ADMIN'`,
    );
    expect(role!.n).toBe('0');
  });

  it('revertir: anula cada stock inicial con su inverso, deja los productos discontinuados y no borra nada', async () => {
    const before = await f.q<{ n: string }>('select count(*)::text as n from stock_movement');
    const res = await revertAndWait(applied.id, 'Se cargó la sucursal equivocada');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'SUCCEEDED',
      summary: { cancelledMovements: 1, discontinuedProducts: 2 },
    });
    expect((await kardexOf('A-1')).map((m) => [m.type, m.quantity])).toEqual([
      ['INITIAL_STOCK', '4.000'],
      ['CANCELLATION', '-4.000'],
    ]);
    expect(await stockOf('A-1')).toEqual({ stock: '0.000', total: '0.000' });
    const after = await f.q<{ n: string }>('select count(*)::text as n from stock_movement');
    expect(Number(after[0]!.n)).toBe(Number(before[0]!.n) + 1);
    expect(
      await f.q(
        "select sku, status::text as status from product where sku in ('A-1', 'A-2') order by sku",
      ),
    ).toEqual([
      { sku: 'A-1', status: 'DISCONTINUED' },
      { sku: 'A-2', status: 'DISCONTINUED' },
    ]);
    const batch = (await f.get(`/api/v1/importaciones/${applied.id}`, admin)).json<
      Batch & { revertReason: string }
    >();
    expect(batch).toMatchObject({
      status: 'REVERTED',
      revertReason: 'Se cargó la sucursal equivocada',
    });
    expect(await audits('import.reverted', applied.id)).toEqual([
      {
        reason: 'Se cargó la sucursal equivocada',
        after: { status: 'REVERTED', cancelledMovements: 1, discontinuedProducts: 2 },
      },
    ]);
    const again = await f.request('POST', `/api/v1/importaciones/${applied.id}/revertir`, admin, {
      reason: 'otra',
    });
    expect(again.statusCode).toBe(409);
    expect(f.errorShape(again).code).toBe('IMPORT_BATCH_NOT_APPLIED');
  });

  it('revertir se rechaza si un producto del lote tuvo un movimiento posterior, y nombra cuáles', async () => {
    const batch = (
      await upload(
        admin,
        csv([product('B-1', { location: 'http-1' }), product('B-2', { location: 'http-1' })]),
      )
    ).json<Batch>();
    await f.request('POST', `/api/v1/importaciones/${batch.id}/ubicaciones`, admin, {
      locations: ['http-1'],
    });
    expect((await applyAndWait(batch.id, admin)).json()).toMatchObject({ status: 'SUCCEEDED' });
    const [b1] = await f.q<{ id: string }>("select id from product where sku = 'B-1'");
    await f.request('POST', `/api/v1/productos/${b1!.id}/precio`, admin, { price: '100' });
    const sale = await f.request('POST', '/api/v1/ventas', admin, {
      lines: [{ productId: b1!.id, quantity: 1 }],
      payment: { method: 'CASH', amount: '100' },
    });
    expect(sale.statusCode, sale.body).toBe(201);

    const res = await f.request('POST', `/api/v1/importaciones/${batch.id}/revertir`, admin, {
      reason: 'error',
    });
    expect(res.statusCode).toBe(409);
    expect(f.errorShape(res)).toMatchObject({ code: 'IMPORT_REVERT_BLOCKED' });
    expect(f.errorShape(res).message).toContain('B-1');
    expect(f.errorShape(res).message).not.toContain('B-2');
    expect((await kardexOf('B-2')).map((m) => m.type)).toEqual(['INITIAL_STOCK']);
    expect(await f.q("select status::text as status from product where sku = 'B-2'")).toEqual([
      { status: 'ACTIVE' },
    ]);
  });

  it('revertir mientras se vende el mismo producto: uno de los dos se rechaza y el saldo queda coherente', async () => {
    const batch = (await upload(admin, csv([product('C-1', { quantity: '1' })]))).json<Batch>();
    await f.request('POST', `/api/v1/importaciones/${batch.id}/ubicaciones`, admin, {
      locations: ['http-1'],
    });
    expect((await applyAndWait(batch.id, admin)).json()).toMatchObject({ status: 'SUCCEEDED' });
    const [c1] = await f.q<{ id: string }>("select id from product where sku = 'C-1'");
    await f.request('POST', `/api/v1/productos/${c1!.id}/precio`, admin, { price: '100' });

    const [revert, sell] = await Promise.all([
      revertAndWait(batch.id, 'carrera'),
      f.request('POST', '/api/v1/ventas', admin, {
        lines: [{ productId: c1!.id, quantity: 1 }],
        payment: { method: 'CASH', amount: '100' },
      }),
    ]);
    // La reversión entra si su trabajo terminó bien; si la venta ganó, es 409 en el acto o un
    // trabajo FAILED con IMPORT_REVERT_BLOCKED.
    const reverted =
      revert.statusCode === 200 && revert.json<{ status: string }>().status === 'SUCCEEDED';
    const ok = [reverted, sell.statusCode === 201];
    expect(ok.filter(Boolean), `${revert.body} | ${sell.body}`).toHaveLength(1);
    const { stock, total } = await stockOf('C-1');
    expect(stock).toBe(total);
    expect(Number(stock)).toBe(0);
  });
});
