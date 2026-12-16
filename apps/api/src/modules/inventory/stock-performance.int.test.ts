import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

// Medición de GET /stock con 50.000 productos (o SISREP_PERF_PRODUCTS), cada uno con stock y costo en
// la central y una parte también en SC1. No corre en la suite normal (tarda y su número depende de
// la máquina): se activa con SISREP_PERF=1. Reporta el p95 de cada forma de consulta, con 4
// peticiones a la vez, incluidos los filtros y órdenes de la pantalla Stock.

const ORG = DEV_SEED.organization.id;
const [CENTRAL, SC1] = DEV_SEED.branches;
const PRODUCTS = Number(process.env.SISREP_PERF_PRODUCTS ?? 50_000);
const SAMPLES = 200;
const CONCURRENCY = 4;

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
};

describe.skipIf(!process.env.SISREP_PERF)('rendimiento de GET /stock', () => {
  const f = useIdorFixture();

  it(`${PRODUCTS} productos: p95 por forma de consulta`, async () => {
    const admin = await f.adminToken();
    const [actor] = await f.q<{ id: string }>("select id from app_user where username = 'admin'");
    const started = performance.now();
    // Carga por SQL, como app_rw: el trigger del saldo corre igual que con la API.
    await f.q(
      `insert into product (organization_id, sku, name)
       select $1, 'PERF-' || g, 'Repuesto de prueba ' || g || ' para motor ficticio'
       from generate_series(1, ${PRODUCTS}) g`,
      [ORG],
    );
    for (const branch of [CENTRAL, SC1]) {
      await f.q(
        `insert into location (organization_id, branch_id, code)
         select $1, $2, 'Z-' || lpad(g::text, 3, '0') from generate_series(1, 200) g`,
        [ORG, branch.id],
      );
    }
    // Central: todos. SC1: uno de cada cinco.
    for (const [branch, every] of [
      [CENTRAL, 1],
      [SC1, 5],
    ] as const) {
      await f.q(
        `insert into product_branch (organization_id, product_id, branch_id, location_id)
         select p.organization_id, p.id, $2,
                (select l.id from location l where l.branch_id = $2
                  and l.code = 'Z-' || lpad((1 + (abs(hashtext(p.sku)) % 200))::text, 3, '0'))
         from product p where p.organization_id = $1 and p.sku like 'PERF-%'
           and (substring(p.sku from 6)::int % $3) = 0`,
        [ORG, branch.id, every],
      );
      await f.q(
        `insert into stock_movement (organization_id, branch_id, product_id, location_id, type,
           quantity, unit_cost, reason, user_id)
         select pb.organization_id, pb.branch_id, pb.product_id, pb.location_id, 'PURCHASE_ENTRY',
                1 + (abs(hashtext(pb.product_id::text)) % 50), 10.5, 'Carga de rendimiento', $3
         from product_branch pb where pb.branch_id = $2 and pb.organization_id = $1`,
        [ORG, branch.id, actor!.id],
      );
      await f.q(
        `insert into product_cost (organization_id, product_id, branch_id, average_cost)
         select organization_id, product_id, branch_id, 10.5 from product_branch
         where branch_id = $2 and organization_id = $1`,
        [ORG, branch.id],
      );
    }
    await f.q('analyze');
    const loadSeconds = (performance.now() - started) / 1000;
    const balances = await f.q<{ n: string }>('select count(*)::text as n from stock_balance');
    expect(Number(balances[0]!.n)).toBe(PRODUCTS + PRODUCTS / 5);

    const products = await f.q<{ id: string }>(
      "select id from product where sku like 'PERF-%' order by random() limit 500",
    );
    const shapes: Record<string, (i: number) => string> = {
      'un producto en una sucursal': (i) =>
        `/api/v1/stock?productId=${products[i % products.length]!.id}&branchId=${CENTRAL.id}`,
      'un producto en todas las sucursales': (i) =>
        `/api/v1/stock?productId=${products[i % products.length]!.id}`,
      'sin producto, una sucursal (primera página, 100 filas)': () =>
        `/api/v1/stock?branchId=${CENTRAL.id}`,
      'sin producto ni sucursal (primera página, 100 filas)': () => '/api/v1/stock',
      // Filtros y órdenes de la pantalla Stock (en el servidor, con cursor).
      'filtro: una palabra del nombre que está en todos («motor»)': () => '/api/v1/stock?q=motor',
      'filtro: dos palabras con número («repuesto 4711»)': (i) =>
        `/api/v1/stock?q=repuesto%20${1 + ((i * 97) % PRODUCTS)}`,
      'filtro: parte de un código («perf-47»)': () => '/api/v1/stock?q=perf-47',
      'filtro: texto sin resultados': () => '/api/v1/stock?q=inexistente-xyz',
      'filtro: ubicación por prefijo («Z-01»), una sucursal': () =>
        `/api/v1/stock?location=Z-01&branchId=${CENTRAL.id}`,
      'filtro: solo con stock': () => '/api/v1/stock?inStock=true',
      'orden: cantidad descendente': () => '/api/v1/stock?sort=quantity&dir=desc',
      'orden: SKU': () => '/api/v1/stock?sort=sku',
      'combinado: texto, sucursal, solo con stock, orden por cantidad': () =>
        `/api/v1/stock?q=motor&branchId=${SC1.id}&inStock=true&sort=quantity&dir=desc`,
    };
    // Segunda página: el cursor de cada orden, pedido una vez antes de medir.
    for (const [label, query] of [
      ['segunda página, orden por cantidad', 'sort=quantity&dir=desc'],
      ['segunda página, texto «motor»', 'q=motor'],
    ] as const) {
      const first = await f.get(`/api/v1/stock?${query}`, admin);
      const cursor = first.json<{ nextCursor: string | null }>().nextCursor;
      expect(cursor).not.toBeNull();
      shapes[label] = () => `/api/v1/stock?${query}&cursor=${cursor}`;
    }

    const report: string[] = [`carga de ${PRODUCTS} productos: ${loadSeconds.toFixed(1)} s`];
    for (const [label, url] of Object.entries(shapes)) {
      for (let i = 0; i < 10; i++) await f.get(url(i), admin); // calentamiento
      const times: number[] = [];
      let next = 0;
      await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
          while (next < SAMPLES) {
            const i = next++;
            const t = performance.now();
            const res = await f.get(url(i), admin);
            times.push(performance.now() - t);
            expect(res.statusCode).toBe(200);
          }
        }),
      );
      report.push(
        `${label}: p50 ${percentile(times, 50).toFixed(1)} ms, p95 ${percentile(times, 95).toFixed(1)} ms, ` +
          `p99 ${percentile(times, 99).toFixed(1)} ms (${SAMPLES} peticiones, ${CONCURRENCY} a la vez)`,
      );
    }
    console.info([`GET /stock con ${PRODUCTS} productos`, ...report].join('\n'));
  }, 900_000);
});
