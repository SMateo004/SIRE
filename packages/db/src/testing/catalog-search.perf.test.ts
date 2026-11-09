import { appendFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createRng,
  DEFAULT_PRODUCT_COUNT,
  generateCatalog,
  loadCatalog,
  type CatalogFixture,
} from './catalog-fixture.js';
import { startTestDatabase, type TestDatabase } from './postgres.js';

// Objetivo de CLAUDE.md §7 y ADR-027: p95 < 300 ms.
//
// Mide SQL de referencia como app_rw, porque todavía no hay endpoint. No incluye HTTP, autenticación,
// permisos, serialización, precios ni stock por sucursal: esas tablas llegan en los HITOS 5 y 6.
const P95_LIMIT_MS = 300;
const PRODUCT_COUNT = Number(process.env['PERF_PRODUCT_COUNT'] ?? DEFAULT_PRODUCT_COUNT);
const SAMPLES_PER_CLASS = Number(process.env['PERF_SAMPLES_PER_CLASS'] ?? 300);
const WARMUP_PER_CLASS = 30;
// Vendedores buscando a la vez.
const CONCURRENCY = Number(process.env['PERF_CONCURRENCY'] ?? 4);
const LIMIT = 20;

const PRODUCT_COLUMNS = 'p.id, p.sku, p.name, b.name as brand, p.price_status, p.attributes';
const TEXT_QUERY = "plainto_tsquery('spanish', immutable_unaccent($2))";
const TRIGRAM_SCORE = 'word_similarity(lower(immutable_unaccent($2)), p.name_search)';
const TEXT_SCORE = `greatest(${TRIGRAM_SCORE}, ts_rank(p.name_tsv, ${TEXT_QUERY}))`;

// Forma que tiene que seguir el endpoint (docs/rendimiento-buscador.md): primero el texto exacto, y
// el trigrama solo si eso no llena la página. Un OR entre los dos índices evalúa word_similarity
// varias veces en cada coincidencia parcial, y con 50.000 productos no entra en 300 ms.
const matchesCte = (extraFilter = '') => `
  exact as materialized (
    select p.id, p.brand_id, ${TEXT_SCORE} as score
    from product p
    where p.organization_id = $1 and p.status = 'ACTIVE'
      and p.name_tsv @@ ${TEXT_QUERY} ${extraFilter}
  ),
  fuzzy as materialized (
    select p.id, p.brand_id, ${TRIGRAM_SCORE} as score
    from product p
    where (select count(*) from exact) < ${LIMIT}
      and p.organization_id = $1 and p.status = 'ACTIVE'
      and lower(immutable_unaccent($2)) <% p.name_search ${extraFilter}
  ),
  matches as (
    select * from exact
    union all
    select * from fuzzy f where not exists (select 1 from exact e where e.id = f.id)
  )`;

const PAGE_COLUMNS = `
  select ${PRODUCT_COLUMNS}, m.score
  from page m
  join product p on p.id = m.id
  left join brand b on b.id = p.brand_id
  order by m.score desc, m.id`;
const PAGE_CTE = `page as (select id, score from matches order by score desc, id limit ${LIMIT})`;

const textPageSql = (extraFilter = '') =>
  `with ${matchesCte(extraFilter)}, ${PAGE_CTE} ${PAGE_COLUMNS}`;

const CODE_SQL = `
  select ${PRODUCT_COLUMNS}, c.type, c.code
  from product_code c
  join product p on p.organization_id = c.organization_id and p.id = c.product_id
  left join brand b on b.id = p.brand_id
  where c.organization_id = $1 and c.normalized_code like normalize_code($2) || '%'
  order by (c.normalized_code = normalize_code($2)) desc, c.normalized_code
  limit ${LIMIT}`;

const TEXT_SQL = textPageSql();

const VEHICLE_SQL = textPageSql(`
  and exists (
    select 1 from product_compatibility pc
    join vehicle v on v.id = pc.vehicle_id
    where pc.organization_id = $1 and pc.product_id = p.id
      and v.natural_key ~ ('\\m' || lower($3) || '\\M')
      and $4::smallint between v.year_from and v.year_to
  )`);

const ATTRIBUTE_SQL = textPageSql('and p.attributes @> $3::jsonb');

// Una sola lectura de coincidencias para la página y las facetas.
const TEXT_WITH_FACETS_SQL = `
  with ${matchesCte()}, ${PAGE_CTE},
  facets as (
    select brand_id, count(*)::int as total from matches
    group by brand_id order by total desc limit 30
  )
  select
    (select json_agg(row_to_json(x)) from (${PAGE_COLUMNS}) x) as items,
    (select json_agg(row_to_json(f)) from facets f) as facets`;

type Statement = readonly [sql: string, params: unknown[]];
type QueryCase = readonly Statement[];

interface QueryClass {
  name: string;
  cases: QueryCase[];
}

const TEXT_TERMS = [
  'filtro de aceite',
  'pastilla freno ceramica',
  'bujia iridio',
  'amortiguador a gas',
  'correa distribucion',
  'bomba de agua',
  'sensor oxigeno',
  'homocinetica exterior',
  'radiador aluminio',
  'kit embrague',
];
const TYPO_TERMS = [
  'pastiya freno',
  'amortiguadr',
  'filtro aseite',
  'alternadro',
  'termostao',
  'rotula suspencion',
  'empaque culata',
  'bugia platino',
];

function buildClasses(fixture: CatalogFixture, org: string): QueryClass[] {
  const r = createRng(7);
  const sample = <T>(items: readonly T[], n: number) =>
    Array.from({ length: n }, () => items[Math.floor(r() * items.length)]!);
  const oem = fixture.codes.filter((c) => c.type === 'OEM');
  const supplier = fixture.codes.filter((c) => c.type === 'SUPPLIER');
  const statement = (sql: string, ...params: unknown[]): QueryCase => [[sql, [org, ...params]]];

  return [
    {
      name: 'código exacto (con separadores)',
      cases: sample([...oem, ...supplier], 200).map((c) => statement(CODE_SQL, c.code)),
    },
    {
      name: 'código por prefijo',
      cases: sample(oem, 200).map((c) =>
        statement(CODE_SQL, c.code.replace(/[\s./-]/g, '').slice(0, 5)),
      ),
    },
    { name: 'texto', cases: TEXT_TERMS.map((t) => statement(TEXT_SQL, t)) },
    { name: 'texto con errores de tipeo', cases: TYPO_TERMS.map((t) => statement(TEXT_SQL, t)) },
    {
      name: 'vehículo y año + texto',
      cases: fixture.vehicles.slice(0, 40).map((v) => {
        const year = Math.floor((v.yearFrom + v.yearTo) / 2);
        return statement(VEHICLE_SQL, 'filtro de aceite', v.model, year);
      }),
    },
    {
      name: 'texto + atributo filtrable',
      cases: [
        statement(ATTRIBUTE_SQL, 'amortiguador', JSON.stringify({ eje: 'Delantero' })),
        statement(ATTRIBUTE_SQL, 'bujia', JSON.stringify({ rosca_mm: 14 })),
        statement(ATTRIBUTE_SQL, 'alternador', JSON.stringify({ amperaje: 90 })),
      ],
    },
    {
      name: 'texto + facetas',
      cases: TEXT_TERMS.map((t) => statement(TEXT_WITH_FACETS_SQL, t)),
    },
    {
      name: 'sin resultados',
      cases: [
        ...statement(CODE_SQL, 'ZZZZ99999').map((s) => [s]),
        ...statement(TEXT_SQL, 'qwxz vvkj').map((s) => [s]),
      ],
    },
  ];
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

async function measure(pool: pg.Pool, cls: QueryClass, total: number): Promise<number[]> {
  const latencies: number[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < total) {
        const queryCase = cls.cases[next++ % cls.cases.length]!;
        const start = performance.now();
        for (const [sql, params] of queryCase) await pool.query(sql, params);
        latencies.push(performance.now() - start);
      }
    }),
  );
  return latencies;
}

describe(`rendimiento del buscador con ${PRODUCT_COUNT} productos`, () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let fixture: CatalogFixture;
  let org: string;

  beforeAll(async () => {
    db = await startTestDatabase();
    await db.migrate();
    fixture = generateCatalog(PRODUCT_COUNT);
    const owner = await db.connect('app_owner');
    try {
      org = await loadCatalog(owner, fixture);
    } finally {
      await owner.end();
    }
    // Umbral del operador <%, para tolerar errores de tipeo (BUS-02). La API tendrá que fijarlo igual.
    pool = new pg.Pool({
      connectionString: db.url('app_rw'),
      max: CONCURRENCY,
      options: '-c pg_trgm.word_similarity_threshold=0.4',
    });
  });

  afterAll(async () => {
    await pool?.end();
    await db?.container.stop();
  });

  it('carga la cantidad pedida de productos', async () => {
    const { rows } = await pool.query<{ total: number }>(
      'select count(*)::int as total from product where organization_id = $1',
      [org],
    );
    expect(rows[0]!.total).toBe(PRODUCT_COUNT);
    expect(fixture.sharedOemCount).toBeGreaterThan(0);
  });

  it(`cada clase de consulta y el total quedan con p95 < ${P95_LIMIT_MS} ms`, async () => {
    const classes = buildClasses(fixture, org);
    const report: { clase: string; muestras: number; p50: number; p95: number; p99: number }[] = [];
    const all: number[] = [];

    for (const cls of classes) {
      await measure(pool, cls, WARMUP_PER_CLASS);
      const latencies = await measure(pool, cls, SAMPLES_PER_CLASS);
      all.push(...latencies);
      report.push({
        clase: cls.name,
        muestras: latencies.length,
        p50: Math.round(percentile(latencies, 50)),
        p95: Math.round(percentile(latencies, 95)),
        p99: Math.round(percentile(latencies, 99)),
      });
    }
    const p95Total = percentile(all, 95);

    console.table(report);
    console.log(
      `Productos: ${PRODUCT_COUNT} · concurrencia: ${CONCURRENCY} · p95 total: ${p95Total.toFixed(1)} ms · límite: ${P95_LIMIT_MS} ms`,
    );

    const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
    if (summaryFile) {
      const lines = report.map(
        (row) =>
          `| ${row.clase} | ${row.muestras} | ${row.p50} | ${row.p95} | ${P95_LIMIT_MS - row.p95} |`,
      );
      appendFileSync(
        summaryFile,
        [
          `### Buscador con ${PRODUCT_COUNT} productos (SQL de referencia)`,
          '',
          `p95 total: **${p95Total.toFixed(1)} ms** · límite: ${P95_LIMIT_MS} ms · concurrencia: ${CONCURRENCY}`,
          '',
          '| Clase | Muestras | p50 (ms) | p95 (ms) | Margen (ms) |',
          '|---|---|---|---|---|',
          ...lines,
          '',
        ].join('\n'),
      );
    }

    // Por clase además del total: una clase lenta y poco frecuente quedaría oculta en el agregado.
    expect(report.filter((row) => row.p95 >= P95_LIMIT_MS)).toEqual([]);
    expect(p95Total).toBeLessThan(P95_LIMIT_MS);
  });

  it('las búsquedas de referencia encuentran lo esperado', async () => {
    const pinned = fixture.codes.find((c) => c.type === 'OEM' && /\s/.test(c.code));
    expect(pinned).toBeDefined();
    const compact = pinned!.code.replace(/[\s./-]/g, '');
    const [spaced, plain] = await Promise.all([
      pool.query<{ id: string }>(CODE_SQL, [org, pinned!.code]),
      pool.query<{ id: string }>(CODE_SQL, [org, compact]),
    ]);
    expect(spaced.rows.map((row) => row.id)).toContain(pinned!.productId);
    expect(plain.rows.map((row) => row.id)).toEqual(spaced.rows.map((row) => row.id));

    const typo = await pool.query<{ name: string }>(TEXT_SQL, [org, 'pastiya freno']);
    expect(typo.rows[0]?.name).toMatch(/^Pastilla de freno/);

    const accent = await pool.query<{ name: string }>(TEXT_SQL, [org, 'bujia']);
    expect(accent.rows[0]?.name).toMatch(/^Bujía/);

    const byVehicle = await pool.query<{ id: string }>(VEHICLE_SQL, [
      org,
      'filtro de aceite',
      'corolla',
      2010,
    ]);
    expect(byVehicle.rows.length).toBeGreaterThan(0);
  });
});
