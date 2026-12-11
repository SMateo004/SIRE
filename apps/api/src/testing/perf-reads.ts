// Mediciones de lectura con 50.000 productos (OLEADA 5): búsqueda con facetas de atributos, lista de
// stock con filtros, lista de transferencias con 5.000 registros y auditoría con 100.000 eventos, todo
// por HTTP con la aplicación real. Lo usa import-performance.int.test.ts (solo con SISREP_PERF=1), con
// los productos que acaba de aplicar el importador.
import { appendFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { DATABASE } from '../infra/database/database.module.js';
import { SC1, SC2 } from './idor-fixture.js';

type Fixture = ReturnType<typeof import('./idor-fixture.js').useIdorFixture>;

export interface Measure {
  name: string;
  samples: number;
  p50: number;
  p95: number;
  max: number;
}

const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;

/** `samples` peticiones, `concurrency` a la vez; devuelve p50, p95 y máximo en ms. */
async function measure(
  name: string,
  samples: number,
  concurrency: number,
  run: (i: number) => Promise<void>,
): Promise<Measure> {
  const times: number[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < samples) {
        const i = next++;
        const t = performance.now();
        await run(i);
        times.push(performance.now() - t);
      }
    }),
  );
  times.sort((a, b) => a - b);
  return {
    name,
    samples,
    p50: Math.round(pct(times, 0.5)),
    p95: Math.round(pct(times, 0.95)),
    max: Math.round(times[times.length - 1]!),
  };
}

type Q = { query: (...a: unknown[]) => Promise<unknown> };

/** Cronometra cada sentencia SQL que manda la API y las resume por texto (para ver qué pesa). */
function profileSql(f: Fixture) {
  const db = f.app.get<{ $client: Q & { connect: (...a: unknown[]) => unknown } }>(DATABASE);
  const client = db.$client;
  const stats = new Map<string, { n: number; total: number; max: number }>();
  let dumped = 0;
  // Cada conexión del pool se envuelve una sola vez: si no, las capas se acumulan en cada préstamo.
  const wrapped = new WeakSet<object>();
  const wrap = (target: Q) => {
    if (wrapped.has(target)) return;
    wrapped.add(target);
    const original = target.query.bind(target);
    target.query = async (...a: unknown[]) => {
      const t = performance.now();
      try {
        return await original(...a);
      } finally {
        const ms = performance.now() - t;
        const text = typeof a[0] === 'string' ? a[0] : ((a[0] as { text?: string })?.text ?? '');
        // SISREP_PERF_SQLDUMP=<archivo>: guarda el plan de las primeras búsquedas lentas (diagnóstico).
        const dump = process.env.SISREP_PERF_SQLDUMP;
        if (dump && text.includes('with exact as materialized') && ms > 300 && dumped < 3) {
          dumped += 1;
          const values =
            (a[0] as { values?: unknown[] })?.values ?? (a[1] as unknown[] | undefined);
          try {
            const plan = (await original(
              `explain (analyze, buffers, costs off) ${text}`,
              values,
            )) as {
              rows: Record<string, string>[];
            };
            appendFileSync(
              dump,
              `${Math.round(ms)} ms ${JSON.stringify(values)}\n${plan.rows.map((r) => r['QUERY PLAN']).join('\n')}\n\n`,
            );
          } catch (error) {
            appendFileSync(dump, `fallo: ${String(error)}\n`);
          }
        }
        const key = text.replace(/\s+/g, ' ').slice(0, 110);
        const row = stats.get(key) ?? { n: 0, total: 0, max: 0 };
        row.n += 1;
        row.total += ms;
        row.max = Math.max(row.max, ms);
        stats.set(key, row);
      }
    };
  };
  wrap(client);
  const originalConnect = client.connect.bind(client);
  client.connect = (...args: unknown[]) => {
    if (typeof args[0] === 'function') {
      const cb = args[0] as (e: unknown, c: Q, d: unknown) => void;
      return originalConnect((e: unknown, c: Q, d: unknown) => {
        if (c) wrap(c);
        cb(e, c, d);
      });
    }
    return (originalConnect() as Promise<Q>).then((c) => {
      wrap(c);
      return c;
    });
  };
  return () =>
    [...stats.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 6)
      .map(
        ([text, r]) =>
          `    ${r.n}× media ${Math.round(r.total / r.n)} ms, máx ${Math.round(r.max)} ms: ${text}`,
      )
      .join('\n');
}

export async function measureReads(
  f: Fixture,
  adminToken: string,
  products: number,
  // Sin atributos configurables (SISREP_PERF_NO_ATTR=1): para medir commits anteriores a las facetas.
  withAttributes = !process.env.SISREP_PERF_NO_ATTR,
) {
  const switched = await f.request('POST', '/api/v1/auth/active-branch', adminToken, {
    branchCode: SC1.code,
  });
  const token = switched.json<{ accessToken: string }>().accessToken;
  const get = async (url: string, expected = 200) => {
    const res = await f.request('GET', url, token);
    if (res.statusCode !== expected) throw new Error(`${url}: ${res.statusCode} ${res.body}`);
    return res;
  };
  const results: Measure[] = [];
  const CONCURRENCY = 4;

  if (withAttributes) {
    // Un atributo filtrable con 5 valores repartidos entre todos los productos.
    const created = await f.request('POST', '/api/v1/atributos', token, {
      key: 'material',
      label: 'Material',
      dataType: 'LIST',
      options: ['Acero', 'Aluminio', 'Goma', 'Plástico', 'Cobre'],
      unitLabel: null,
      required: false,
      filterable: true,
      categoryIds: [],
    });
    expect(created.statusCode, created.body).toBe(201);
    await f.q(
      `update product set attributes = attributes || jsonb_build_object('material',
         (array['Acero','Aluminio','Goma','Plástico','Cobre'])[1 + (abs(hashtext(id::text)) % 5)])
       where organization_id = (select organization_id from branch where id = $1)`,
      [SC1.id],
    );
    await f.q('analyze product');
  }

  // Estadísticas al día y listas pendientes de los índices GIN vaciadas, como las deja el autovacuum en
  // producción: sin ello el planificador usa un plan de tabla vacía y las mediciones salen peores que lo real.
  await f.q('vacuum analyze');
  const sqlSummary = profileSql(f);
  // --- Búsqueda: código, texto, texto con faceta, faceta sola, y un texto que coincide con todo.
  const idx = (i: number) => (i * 7919) % products;
  // La pantalla pide primero los resultados (facets=none) y después las facetas (facets=only).
  const search = (q: string) => `/api/v1/catalog/search?${q}&facets=none`;
  const facetsOnly = (q: string) => `/api/v1/catalog/search?${q}&facets=only`;
  const together = (q: string) => `/api/v1/catalog/search?${q}`;
  results.push(
    await measure('búsqueda por código interno', 200, CONCURRENCY, async (i) => {
      await get(search(`q=PERF-${idx(i)}`));
    }),
    await measure('búsqueda por OEM', 200, CONCURRENCY, async (i) => {
      await get(search(`q=OEM-${idx(i)}`));
    }),
    await measure('búsqueda por texto', 200, CONCURRENCY, async (i) => {
      await get(search(`q=${encodeURIComponent(`repuesto medición ${idx(i)}`)}`));
    }),
    await measure('texto con tilde mal escrita', 100, CONCURRENCY, async (i) => {
      await get(search(`q=${encodeURIComponent(`respuesto medicion ${idx(i)}`)}`));
    }),
    await measure('texto que coincide con todo', 100, CONCURRENCY, async () => {
      await get(search('q=repuesto'));
    }),
    // ADR-038 (b): una sola palabra con una errata que se parece a todo el catálogo.
    await measure('errata que coincide con todo', 100, CONCURRENCY, async () => {
      await get(search('q=respuesto'));
    }),
  );
  if (withAttributes) {
    results.push(
      await measure('búsqueda con faceta de atributo', 200, CONCURRENCY, async (i) => {
        await get(
          search(`q=${encodeURIComponent(`medición ${idx(i) % 100}`)}&attr=material:Acero`),
        );
      }),
      await measure('texto que coincide con todo + faceta', 100, CONCURRENCY, async () => {
        await get(search('q=repuesto&attr=material:Goma'));
      }),
      // Facetas: la segunda petición de la pantalla.
      await measure('facetas: texto que coincide con todo', 100, CONCURRENCY, async () => {
        const res = await get(facetsOnly('q=repuesto'));
        expect(res.json<{ items: unknown[] }>().items).toEqual([]);
        expect(res.json<{ facets: { attributes: unknown[] } }>().facets.attributes.length).toBe(1);
      }),
      await measure('facetas: texto + atributo', 100, CONCURRENCY, async () => {
        await get(facetsOnly('q=repuesto&attr=material:Goma'));
      }),
      // Todo en una petición (el contrato por defecto): se informa, no es lo que pide la pantalla.
      await measure('todo junto: texto que coincide con todo', 100, CONCURRENCY, async () => {
        await get(together('q=repuesto'));
      }),
      await measure('texto con tilde mal escrita + faceta', 100, CONCURRENCY, async (i) => {
        await get(
          search(`q=${encodeURIComponent(`respuesto medicion ${idx(i)}`)}&attr=material:Cobre`),
        );
      }),
    );
  }

  console.info(`MEDICION SQL de la búsqueda:
${sqlSummary()}`);

  // --- Lista de stock con filtros.
  const stock = (extra: string) => `/api/v1/stock?branchId=${SC1.id}&limit=50&${extra}`;
  results.push(
    await measure('stock: sin filtros', 100, CONCURRENCY, async () => {
      await get(stock(''));
    }),
    await measure('stock: texto + con stock', 100, CONCURRENCY, async (i) => {
      await get(stock(`q=${encodeURIComponent(`medición ${idx(i) % 1000}`)}&inStock=true`));
    }),
    await measure('stock: por ubicación', 100, CONCURRENCY, async (i) => {
      await get(stock(`location=P-${i % 200}&inStock=true`));
    }),
  );
  // Paginar a fondo: 20 páginas seguidas por cursor.
  let cursor: string | null = null;
  const deepPages: number[] = [];
  for (let page = 0; page < 20; page++) {
    const t = performance.now();
    const res = await get(stock(cursor ? `cursor=${encodeURIComponent(cursor)}` : ''));
    deepPages.push(performance.now() - t);
    cursor = res.json<{ nextCursor: string | null }>().nextCursor;
    if (!cursor) break;
  }
  deepPages.sort((a, b) => a - b);
  results.push({
    name: 'stock: 20 páginas por cursor',
    samples: deepPages.length,
    p50: Math.round(pct(deepPages, 0.5)),
    p95: Math.round(pct(deepPages, 0.95)),
    max: Math.round(deepPages[deepPages.length - 1]!),
  });

  // --- Transferencias: 5.000 registros con estados mezclados.
  await f.q(
    `insert into transfer (organization_id, origin_branch_id, destination_branch_id, status, requested_by,
                           sent_at, sent_by, received_at, received_by, cancelled_at, cancelled_by, cancel_reason)
     select b.organization_id,
            case when g % 2 = 0 then $1::uuid else $2::uuid end,
            case when g % 2 = 0 then $2::uuid else $1::uuid end,
            st.status::transfer_status, u.id,
            case when st.status in ('SENT','RECEIVED') then now() end,
            case when st.status in ('SENT','RECEIVED') then u.id end,
            case when st.status = 'RECEIVED' then now() end,
            case when st.status = 'RECEIVED' then u.id end,
            case when st.status = 'CANCELLED' then now() end,
            case when st.status = 'CANCELLED' then u.id end,
            case when st.status = 'CANCELLED' then 'Medición' end
     from generate_series(1, 5000) g
     join branch b on b.id = $1
     cross join lateral (select id from app_user where organization_id = b.organization_id limit 1) u
     cross join lateral (select (array['REQUESTED','SENT','RECEIVED','CANCELLED'])[1 + g % 4] as status) st`,
    [SC1.id, SC2.id],
  );
  await f.q('analyze transfer');
  const [transfers] = await f.q<{ n: string }>('select count(*)::text as n from transfer');
  expect(Number(transfers!.n)).toBeGreaterThanOrEqual(5000);
  results.push(
    await measure('transferencias: primera página', 100, CONCURRENCY, async () => {
      await get('/api/v1/transferencias?limit=50');
    }),
    await measure('transferencias: por estado y sucursal', 100, CONCURRENCY, async (i) => {
      const status = ['REQUESTED', 'SENT', 'RECEIVED', 'CANCELLED'][i % 4];
      await get(
        `/api/v1/transferencias?limit=50&status=${status}&branchId=${SC1.id}&direction=out`,
      );
    }),
    await measure('transferencias: página profunda (before)', 100, CONCURRENCY, async (i) => {
      await get(`/api/v1/transferencias?limit=50&before=${200 + (i % 50) * 50}`);
    }),
  );

  // --- Auditoría: 100.000 eventos repartidos en 90 días.
  await f.q(
    `insert into audit_event (organization_id, branch_id, occurred_at, actor_user_id, category, action,
                              entity_type, entity_id, reason)
     select b.organization_id, b.id, now() - (g * interval '78 seconds'),
            (select id from app_user where organization_id = b.organization_id limit 1),
            case when g % 7 = 0 then 'security' else 'domain' end::audit_category,
            (array['venta.creada','stock.ajustado','precio.cambiado','login.exitoso','transferencia.enviada'])[1 + g % 5],
            (array['sale','stock_movement','product','session','transfer'])[1 + g % 5],
            'E-' || (g % 20000), 'Medición'
     from generate_series(1, 100000) g, branch b where b.id = $1`,
    [SC1.id],
  );
  await f.q('analyze audit_event');
  const [events] = await f.q<{ n: string }>('select count(*)::text as n from audit_event');
  expect(Number(events!.n)).toBeGreaterThanOrEqual(100_000);
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  results.push(
    await measure('auditoría: primera página', 100, CONCURRENCY, async () => {
      await get('/api/v1/auditoria?limit=50');
    }),
    await measure('auditoría: por acción', 100, CONCURRENCY, async (i) => {
      const action = ['venta.creada', 'stock.ajustado', 'precio.cambiado'][i % 3];
      await get(`/api/v1/auditoria?limit=50&action=${action}`);
    }),
    await measure('auditoría: por entidad', 100, CONCURRENCY, async (i) => {
      await get(`/api/v1/auditoria?limit=50&entityType=sale&entityId=E-${(i * 5) % 20000}`);
    }),
    await measure('auditoría: última semana + categoría', 100, CONCURRENCY, async () => {
      await get(`/api/v1/auditoria?limit=50&category=security&from=${encodeURIComponent(week)}`);
    }),
  );
  let auditCursor: string | null = null;
  const auditPages: number[] = [];
  for (let page = 0; page < 40; page++) {
    const t = performance.now();
    const res = await get(
      `/api/v1/auditoria?limit=200${auditCursor ? `&cursor=${encodeURIComponent(auditCursor)}` : ''}`,
    );
    auditPages.push(performance.now() - t);
    auditCursor = res.json<{ nextCursor: string | null }>().nextCursor;
    if (!auditCursor) break;
  }
  auditPages.sort((a, b) => a - b);
  results.push({
    name: 'auditoría: 40 páginas de 200 por cursor',
    samples: auditPages.length,
    p50: Math.round(pct(auditPages, 0.5)),
    p95: Math.round(pct(auditPages, 0.95)),
    max: Math.round(auditPages[auditPages.length - 1]!),
  });

  return results;
}

interface BackupCore {
  adminUrl(): string;
  dump(url: string, database: string, dir: string): Promise<string>;
  restoreInto(url: string, file: string): Promise<string>;
  dropRestore(url: string, database: string): Promise<void>;
  withDatabase(url: string, database: string): string;
  withClient<T>(
    url: string,
    work: (client: {
      query(sql: string): Promise<{ rows: Record<string, string>[] }>;
    }) => Promise<T>,
  ): Promise<T>;
}

/**
 * Copia y restauración de la base con los 50.000 productos, con los mismos pasos que `pnpm backup`
 * (scripts/backup-core.mjs): pg_dump en formato custom, pg_restore en una base nueva y comparación de
 * filas tabla por tabla. Con SISREP_PERF_KEEP=1 la base restaurada se conserva (para EXPLAIN a mano).
 */
export async function backupRestoreTiming(f: Fixture) {
  const specifier = new URL('../../../../scripts/backup-core.mjs', import.meta.url).href;
  const core = (await import(/* @vite-ignore */ specifier)) as BackupCore;
  const url = core.adminUrl();
  const [current] = await f.q<{ db: string }>('select current_database() as db');
  const source = current!.db;
  const dir = process.env.SISREP_PERF_DUMP_DIR ?? join(tmpdir(), 'sisrep-perf-dump');
  mkdirSync(dir, { recursive: true });

  const t0 = performance.now();
  const file = await core.dump(url, source, dir);
  const dumpSeconds = (performance.now() - t0) / 1000;
  const megabytes = statSync(file).size / 1024 / 1024;

  const t1 = performance.now();
  const restored = await core.restoreInto(url, file);
  const restoreSeconds = (performance.now() - t1) / 1000;

  const tables = (
    await f.q<{ t: string }>(
      "select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1",
    )
  ).map((row) => row.t);
  const countAll = (client: Parameters<Parameters<BackupCore['withClient']>[1]>[0]) =>
    Promise.all(
      tables.map(async (t) => [
        t,
        (await client.query(`select count(*) as n from "${t}"`)).rows[0]!.n,
      ]),
    );
  const original = await core.withClient(core.withDatabase(url, source), countAll);
  const copy = await core.withClient(core.withDatabase(url, restored), countAll);
  expect(copy).toEqual(original);
  const rows = original.reduce((sum, [, n]) => sum + Number(n), 0);

  if (!process.env.SISREP_PERF_KEEP) {
    await core.dropRestore(url, restored);
    rmSync(file, { force: true });
  }
  return { tables: tables.length, rows, megabytes, dumpSeconds, restoreSeconds, restored };
}
