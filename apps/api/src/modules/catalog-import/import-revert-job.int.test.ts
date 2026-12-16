// Revertir el lote en segundo plano (MW-21), igual que aplicarlo (MW-20): POST /revertir responde 202
// con el trabajo; GET /reversion lo consulta con el progreso (movimientos anulados). Lo que impide
// revertir (no aplicado, un producto con movimientos después) sigue respondiendo 409 en el acto. El
// éxito queda en la misma transacción que la reversión; una falla no anula nada y no filtra el
// mensaje interno; un trabajo huérfano se da por interrumpido. Un solo trabajo en curso por lote,
// sea de aplicar o de revertir.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import { StockService } from '../inventory/index.js';
import { PRODUCT_COLUMNS } from './internal/columns.js';
import { IMPORT_REVERT_CHUNK, ImportBatchService } from './internal/import-batch.service.js';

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
  location: 'rev-1',
  quantity: '3',
  unitCost: '10',
  currency: 'BOB',
  ...extra,
});

interface Job {
  id: string;
  batchId: string;
  kind: 'APPLY' | 'REVERT';
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  totalRows: number;
  processedRows: number;
  summary: Record<string, number> | null;
  error: { code: string; message: string } | null;
}

describe('importador: reversión en segundo plano', () => {
  const f = useIdorFixture();
  let admin: string;
  let importer: string;
  let service: ImportBatchService;

  afterEach(() => {
    vi.restoreAllMocks();
    service.revertChunkSize = IMPORT_REVERT_CHUNK;
  });

  const upload = async (rows: Row[]) => {
    const res = await f.app.inject({
      method: 'POST',
      url: `/api/v1/importaciones?archivo=rev-${crypto.randomUUID()}.csv&branchId=${SC1.id}`,
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'text/csv' },
      payload: csv(rows),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  async function waitFor(path: string, done: (job: Job) => boolean) {
    // Con plazo y no con vueltas contadas: en CI, con otros archivos en paralelo, cada consulta tarda más.
    for (const deadline = Date.now() + JOB_WAIT_MS; Date.now() < deadline;) {
      const res = await f.get(path, admin);
      expect(res.statusCode, res.body).toBe(200);
      const job = res.json<Job>();
      if (done(job)) return job;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('El trabajo no llegó al estado esperado');
  }
  const finished = (job: Job) => job.status === 'SUCCEEDED' || job.status === 'FAILED';
  const reversion = (id: string) => `/api/v1/importaciones/${id}/reversion`;
  /** Un lote aplicado (por su trabajo) con las filas dadas. */
  const applied = async (rows: Row[]) => {
    const id = await upload(rows);
    await f.request('POST', `/api/v1/importaciones/${id}/ubicaciones`, admin, {
      locations: ['rev-1'],
    });
    const res = await f.request('POST', `/api/v1/importaciones/${id}/aplicar`, admin, {
      acceptBrands: [],
      acceptCategories: [],
    });
    expect(res.statusCode, res.body).toBe(202);
    expect(await waitFor(`/api/v1/importaciones/${id}/aplicacion`, finished)).toMatchObject({
      status: 'SUCCEEDED',
    });
    return id;
  };
  const revert = (id: string, token = admin, reason: unknown = 'Sucursal equivocada') =>
    f.request('POST', `/api/v1/importaciones/${id}/revertir`, token, { reason });
  const batchStatus = async (id: string) =>
    (
      await f.q<{ status: string }>(
        'select status::text as status from import_batch where id = $1',
        [id],
      )
    )[0]!.status;
  const cancellations = async (id: string) =>
    (
      await f.q<{ n: string }>(
        `select count(*)::text as n from stock_movement c
         join stock_movement m on m.id = c.reverses_movement_id
         where m.reference_type = 'import_batch' and m.reference_id = $1`,
        [id],
      )
    )[0]!.n;
  const balanceIsSumOfMovements = async () => {
    const [row] = await f.q<{ balance: string | null; moves: string | null }>(
      `select (select sum(quantity)::text from stock_balance where branch_id = $1) as balance,
              (select sum(quantity)::text from stock_movement where branch_id = $1) as moves`,
      [SC1.id],
    );
    expect(row!.balance).toBe(row!.moves);
  };

  it('prepara: un ADMIN con la sucursal activa y un rol con importacion.ejecutar sin revertir', async () => {
    const token = await f.adminToken();
    const res = await f.request('POST', '/api/v1/auth/active-branch', token, {
      branchCode: SC1.code,
    });
    admin = res.json<{ accessToken: string }>().accessToken;
    const [role] = await f.q<{ id: string }>(
      `insert into role (organization_id, name, scope)
       select organization_id, 'Solo importa (reversión)', 'ORGANIZATION' from branch where id = $1 returning id`,
      [SC1.id],
    );
    await f.q(
      "insert into role_permission (role_id, permission_key) values ($1, 'importacion.ejecutar')",
      [role!.id],
    );
    importer = (await f.login((await f.createUser(role!.id, null)).username)).token;
    // Para vender un producto del lote (lo que impide revertirlo).
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
    service = f.app.get(ImportBatchService);
  });

  it('responde 202 con el trabajo; al terminar, el conteo, el lote revertido y el saldo igual a los movimientos', async () => {
    const id = await applied([product('R-1'), product('R-2', { quantity: '0' }), product('R-3')]);
    const res = await revert(id);
    expect(res.statusCode, res.body).toBe(202);
    const job = res.json<Job>();
    expect(job).toMatchObject({
      batchId: id,
      kind: 'REVERT',
      status: 'QUEUED',
      processedRows: 0,
      error: null,
    });

    const done = await waitFor(reversion(id), finished);
    expect(done).toMatchObject({
      id: job.id,
      kind: 'REVERT',
      status: 'SUCCEEDED',
      totalRows: 2,
      processedRows: 2,
      summary: { cancelledMovements: 2, discontinuedProducts: 3 },
      error: null,
    });
    expect(await batchStatus(id)).toBe('REVERTED');
    expect(await cancellations(id)).toBe('2');
    await balanceIsSumOfMovements();
    // La aplicación sigue consultándose aparte: su trabajo no cambió.
    expect((await f.get(`/api/v1/importaciones/${id}/aplicacion`, admin)).json()).toMatchObject({
      kind: 'APPLY',
      status: 'SUCCEEDED',
    });
    const again = await revert(id);
    expect(again.statusCode).toBe(409);
    expect(f.errorShape(again).code).toBe('IMPORT_BATCH_NOT_APPLIED');
  });

  it('el progreso se ve mientras corre, y otro pedido del mismo lote recibe 409', async () => {
    const id = await applied([product('S-1'), product('S-2'), product('S-3')]);
    service.revertChunkSize = 1;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stock = f.app.get(StockService);
    const original = stock.cancelMovement.bind(stock);
    let calls = 0;
    vi.spyOn(stock, 'cancelMovement').mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 2) await gate;
      return original(...args);
    });

    expect((await revert(id)).statusCode).toBe(202);
    const running = await waitFor(reversion(id), (job) => job.processedRows === 1);
    expect(running).toMatchObject({ status: 'RUNNING', totalRows: 3, processedRows: 1 });

    const second = await revert(id);
    expect(second.statusCode, second.body).toBe(409);
    expect(f.errorShape(second).code).toBe('IMPORT_BATCH_REVERTING');

    release();
    expect(await waitFor(reversion(id), finished)).toMatchObject({
      status: 'SUCCEEDED',
      processedRows: 3,
    });
    expect(await batchStatus(id)).toBe('REVERTED');
  });

  it('una falla a mitad queda FAILED con un mensaje propio, sin anular nada; después se puede volver a revertir', async () => {
    const id = await applied([product('T-1'), product('T-2')]);
    service.revertChunkSize = 1;
    const stock = f.app.get(StockService);
    const original = stock.cancelMovement.bind(stock);
    let calls = 0;
    vi.spyOn(stock, 'cancelMovement').mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error('detalle interno de la base');
      return original(...args);
    });

    expect((await revert(id)).statusCode).toBe(202);
    const failed = await waitFor(reversion(id), finished);
    expect(failed).toMatchObject({
      status: 'FAILED',
      summary: null,
      error: {
        code: 'IMPORT_REVERT_FAILED',
        message: 'No se pudo revertir el lote: no se anuló nada. Vuelve a intentarlo.',
      },
    });
    expect(JSON.stringify(failed)).not.toContain('detalle interno');
    expect(await batchStatus(id)).toBe('APPLIED');
    expect(await cancellations(id)).toBe('0');

    vi.restoreAllMocks();
    expect((await revert(id)).statusCode).toBe(202);
    expect(await waitFor(reversion(id), finished)).toMatchObject({
      status: 'SUCCEEDED',
      processedRows: 2,
    });
    await balanceIsSumOfMovements();
  });

  it('lo que impide revertir responde 409 en el acto y no crea trabajo', async () => {
    const pending = await upload([product('U-1')]);
    const notApplied = await revert(pending);
    expect(notApplied.statusCode).toBe(409);
    expect(f.errorShape(notApplied).code).toBe('IMPORT_BATCH_NOT_APPLIED');

    const id = await applied([product('U-2'), product('U-3')]);
    const [u2] = await f.q<{ id: string }>("select id from product where sku = 'U-2'");
    await f.request('POST', `/api/v1/productos/${u2!.id}/precio`, admin, { price: '100' });
    const sale = await f.request('POST', '/api/v1/ventas', admin, {
      lines: [{ productId: u2!.id, quantity: 1 }],
      payment: { method: 'CASH', amount: '100' },
    });
    expect(sale.statusCode, sale.body).toBe(201);
    const blocked = await revert(id);
    expect(blocked.statusCode).toBe(409);
    expect(f.errorShape(blocked)).toMatchObject({ code: 'IMPORT_REVERT_BLOCKED' });
    expect(f.errorShape(blocked).message).toContain('U-2');

    expect((await f.get(reversion(id), admin)).statusCode).toBe(404);
    expect(
      await f.q("select id from import_apply_job where batch_id = $1 and kind = 'REVERT'", [id]),
    ).toEqual([]);
  });

  // H4: un producto importado con cantidad 0 no tiene fila de costo, y el cerrojo de costo no lo
  // cubría. Su compra podía confirmarse entre la comprobación de «otros movimientos» y el final de la
  // reversión: el lote revertido y el producto DISCONTINUED con stock que la reversión no vio.
  it('H4: la compra de un producto de cantidad 0 espera a la reversión en curso, no se cuela en el medio', async () => {
    const id = await applied([product('H4-1'), product('H4-2', { quantity: '0' })]);
    const [zero] = await f.q<{ id: string }>("select id from product where sku = 'H4-2'");
    expect(await f.q('select 1 from product_cost where product_id = $1', [zero!.id])).toEqual([]);

    // La reversión se detiene en su primera anulación: ya pasó la comprobación y tomó los cerrojos.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let paused!: () => void;
    const checked = new Promise<void>((resolve) => (paused = resolve));
    const stock = f.app.get(StockService);
    const original = stock.cancelMovement.bind(stock);
    vi.spyOn(stock, 'cancelMovement').mockImplementation(async (...args) => {
      paused();
      await gate;
      return original(...args);
    });
    expect((await revert(id)).statusCode).toBe(202);
    await checked;

    let settled = false;
    const purchase = f
      .request('POST', '/api/v1/compras', admin, {
        branchId: SC1.id,
        items: [{ productId: zero!.id, quantity: '2', unitCost: '10', location: 'rev-1' }],
      })
      .finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Antes del arreglo la compra terminaba aquí, con la reversión a medio camino.
    expect(settled).toBe(false);

    release();
    expect(await waitFor(reversion(id), finished)).toMatchObject({
      status: 'SUCCEEDED',
      summary: { cancelledMovements: 1, discontinuedProducts: 2 },
    });
    // Quedó después: la reversión ya terminó cuando la compra registró su entrada.
    const bought = await purchase;
    expect(bought.statusCode, bought.body).toBe(201);
    expect(await batchStatus(id)).toBe('REVERTED');
    await balanceIsSumOfMovements();
  });

  it('un trabajo huérfano (el servidor se reinició) se informa interrumpido y no bloquea otro intento', async () => {
    const id = await applied([product('V-1')]);
    await f.q(
      `insert into import_apply_job (organization_id, batch_id, kind, status, total_rows, processed_rows, requested_by_user_id, started_at)
       select b.organization_id, b.id, 'REVERT', 'RUNNING', 1, 0, b.created_by_user_id, now() from import_batch b where b.id = $1`,
      [id],
    );
    const orphan = (await f.get(reversion(id), admin)).json<Job>();
    expect(orphan).toMatchObject({
      kind: 'REVERT',
      status: 'FAILED',
      error: {
        code: 'IMPORT_REVERT_INTERRUPTED',
        message:
          'La reversión se interrumpió (se reinició el servidor): no se anuló nada. Vuelve a revertirlo.',
      },
    });
    expect((await revert(id)).statusCode).toBe(202);
    expect(await waitFor(reversion(id), finished)).toMatchObject({ status: 'SUCCEEDED' });
  });

  it('revertir y consultar piden importacion.revertir; motivo obligatorio; un lote que no existe es 404', async () => {
    const id = await applied([product('W-1')]);
    expect((await revert(id, importer)).statusCode).toBe(403);
    expect((await f.get(reversion(id), importer)).statusCode).toBe(403);
    expect((await revert(id, admin, '')).statusCode).toBe(422);
    expect((await f.get(reversion(crypto.randomUUID()), admin)).statusCode).toBe(404);
    expect(await batchStatus(id)).toBe('APPLIED');
  });
});
