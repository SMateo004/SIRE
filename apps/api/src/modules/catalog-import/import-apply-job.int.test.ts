// Aplicar el lote en segundo plano (IMP-17, MW-20): POST /aplicar responde 202 con el trabajo y su
// estado; GET /aplicacion lo consulta con el progreso. Las comprobaciones del lote siguen
// respondiendo 409 en el acto. El éxito queda en la misma transacción que la aplicación; una falla
// no deja nada escrito y no filtra el mensaje interno; un trabajo huérfano (se reinició el servidor)
// se da por interrumpido y no bloquea otro intento.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import { StockService } from '../inventory/index.js';
import { PRODUCT_COLUMNS } from './internal/columns.js';
import { IMPORT_APPLY_CHUNK, ImportBatchService } from './internal/import-batch.service.js';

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
  location: 'job-1',
  quantity: '3',
  unitCost: '10',
  currency: 'BOB',
  ...extra,
});

interface Job {
  id: string;
  batchId: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  totalRows: number;
  processedRows: number;
  summary: {
    createdProducts: number;
    skippedRows: number;
    units: number;
    movements: number;
  } | null;
  error: { code: string; message: string } | null;
}

describe('importador: aplicación en segundo plano', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  let service: ImportBatchService;

  afterEach(() => {
    vi.restoreAllMocks();
    service.applyChunkSize = IMPORT_APPLY_CHUNK;
  });

  const upload = async (rows: Row[]) => {
    const res = await f.app.inject({
      method: 'POST',
      url: `/api/v1/importaciones?archivo=job-${crypto.randomUUID()}.csv&branchId=${SC1.id}`,
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'text/csv' },
      payload: csv(rows),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  const accept = (id: string, locations: string[]) =>
    f.request('POST', `/api/v1/importaciones/${id}/ubicaciones`, admin, { locations });
  const apply = (id: string, token = admin) =>
    f.request('POST', `/api/v1/importaciones/${id}/aplicar`, token, {
      acceptBrands: [],
      acceptCategories: [],
    });
  const status = (id: string, token = admin) =>
    f.get(`/api/v1/importaciones/${id}/aplicacion`, token);
  async function waitFor(id: string, done: (job: Job) => boolean) {
    // Con plazo y no con vueltas contadas: en CI, con otros archivos en paralelo, cada consulta tarda más.
    for (const deadline = Date.now() + JOB_WAIT_MS; Date.now() < deadline;) {
      const res = await status(id);
      expect(res.statusCode, res.body).toBe(200);
      const job = res.json<Job>();
      if (done(job)) return job;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('El trabajo no llegó al estado esperado');
  }
  const finished = (job: Job) => job.status === 'SUCCEEDED' || job.status === 'FAILED';
  const balanceIsSumOfMovements = async () => {
    const [row] = await f.q<{ balance: string | null; moves: string | null }>(
      `select (select sum(quantity)::text from stock_balance where branch_id = $1) as balance,
              (select sum(quantity)::text from stock_movement where branch_id = $1) as moves`,
      [SC1.id],
    );
    expect(row!.balance).toBe(row!.moves);
  };
  const batchStatus = async (id: string) =>
    (
      await f.q<{ status: string }>(
        'select status::text as status from import_batch where id = $1',
        [id],
      )
    )[0]!.status;

  it('prepara: un ADMIN con la sucursal activa y un vendedor', async () => {
    const token = await f.adminToken();
    const res = await f.request('POST', '/api/v1/auth/active-branch', token, {
      branchCode: SC1.code,
    });
    admin = res.json<{ accessToken: string }>().accessToken;
    seller = (await f.login((await f.createSeller()).username)).token;
    service = f.app.get(ImportBatchService);
  });

  it('responde 202 con el trabajo; al terminar, el resumen, el lote aplicado y el saldo igual a los movimientos', async () => {
    const id = await upload([product('J-1'), product('J-2', { quantity: '0' }), product('J-3')]);
    await accept(id, ['job-1']);
    const res = await apply(id);
    expect(res.statusCode, res.body).toBe(202);
    const job = res.json<Job>();
    expect(job).toMatchObject({ batchId: id, status: 'QUEUED', processedRows: 0, error: null });
    expect(job.id).toMatch(/^[0-9a-f-]{36}$/);

    const done = await waitFor(id, finished);
    expect(done).toMatchObject({
      id: job.id,
      status: 'SUCCEEDED',
      totalRows: 3,
      processedRows: 3,
      summary: { createdProducts: 3, skippedRows: 0, units: 6, movements: 2 },
      error: null,
    });
    expect(await batchStatus(id)).toBe('APPLIED');
    await balanceIsSumOfMovements();
    const again = await apply(id);
    expect(again.statusCode).toBe(409);
    expect(f.errorShape(again).code).toBe('IMPORT_BATCH_APPLIED');
  });

  it('el progreso se ve mientras corre, y otro pedido del mismo lote recibe 409', async () => {
    const id = await upload([product('K-1'), product('K-2'), product('K-3')]);
    await accept(id, ['job-1']);
    service.applyChunkSize = 1;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stock = f.app.get(StockService);
    const original = stock.recordInitialStock.bind(stock);
    let calls = 0;
    vi.spyOn(stock, 'recordInitialStock').mockImplementation(async (tx, input) => {
      calls += 1;
      if (calls === 2) await gate;
      return original(tx, input);
    });

    expect((await apply(id)).statusCode).toBe(202);
    const running = await waitFor(id, (job) => job.processedRows === 1);
    expect(running).toMatchObject({ status: 'RUNNING', totalRows: 3, processedRows: 1 });

    const second = await apply(id);
    expect(second.statusCode, second.body).toBe(409);
    expect(f.errorShape(second).code).toBe('IMPORT_BATCH_APPLYING');

    release();
    expect(await waitFor(id, finished)).toMatchObject({
      status: 'SUCCEEDED',
      processedRows: 3,
    });
    expect(await batchStatus(id)).toBe('APPLIED');
  });

  it('una falla a mitad queda FAILED con un mensaje propio, sin escribir nada; después se puede volver a aplicar', async () => {
    const id = await upload([product('L-1'), product('L-2')]);
    await accept(id, ['job-1']);
    service.applyChunkSize = 1;
    const stock = f.app.get(StockService);
    const original = stock.recordInitialStock.bind(stock);
    let calls = 0;
    vi.spyOn(stock, 'recordInitialStock').mockImplementation(async (tx, input) => {
      calls += 1;
      if (calls === 2) throw new Error('detalle interno de la base');
      return original(tx, input);
    });

    expect((await apply(id)).statusCode).toBe(202);
    const failed = await waitFor(id, finished);
    expect(failed).toMatchObject({
      status: 'FAILED',
      summary: null,
      error: {
        code: 'IMPORT_APPLY_FAILED',
        message: 'No se pudo aplicar el lote: no se cargó nada. Vuelve a intentarlo.',
      },
    });
    expect(JSON.stringify(failed)).not.toContain('detalle interno');
    expect(await batchStatus(id)).toBe('VALIDATED');
    expect(await f.q("select id from product where sku in ('L-1', 'L-2')")).toEqual([]);

    vi.restoreAllMocks();
    expect((await apply(id)).statusCode).toBe(202);
    expect(await waitFor(id, finished)).toMatchObject({ status: 'SUCCEEDED', processedRows: 2 });
    await balanceIsSumOfMovements();
  });

  it('lo que el lote no cumple responde 409 en el acto y no crea trabajo', async () => {
    const id = await upload([product('M-1', { location: 'job-nueva' })]);
    const res = await apply(id);
    expect(res.statusCode).toBe(409);
    expect(f.errorShape(res).code).toBe('IMPORT_NEW_LOCATIONS_NOT_ACCEPTED');
    expect((await status(id)).statusCode).toBe(404);
    expect(await f.q('select id from import_apply_job where batch_id = $1', [id])).toEqual([]);
  });

  it('un trabajo huérfano (el servidor se reinició) se informa interrumpido y no bloquea otro intento', async () => {
    const id = await upload([product('N-1')]);
    await accept(id, ['job-1']);
    await f.q(
      `insert into import_apply_job (organization_id, batch_id, status, total_rows, processed_rows, requested_by_user_id, started_at)
       select b.organization_id, b.id, 'RUNNING', 1, 0, b.created_by_user_id, now() from import_batch b where b.id = $1`,
      [id],
    );
    const orphan = (await status(id)).json<Job>();
    expect(orphan).toMatchObject({
      status: 'FAILED',
      error: { code: 'IMPORT_APPLY_INTERRUPTED' },
    });
    expect((await apply(id)).statusCode).toBe(202);
    expect(await waitFor(id, finished)).toMatchObject({ status: 'SUCCEEDED' });
  });

  it('consultar pide importacion.ejecutar; un lote que no existe es 404', async () => {
    const id = await upload([product('O-1')]);
    expect((await status(id, seller)).statusCode).toBe(403);
    expect((await apply(id, seller)).statusCode).toBe(403);
    expect((await status(crypto.randomUUID())).statusCode).toBe(404);
  });
});
