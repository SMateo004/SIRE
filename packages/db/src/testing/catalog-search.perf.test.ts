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
// Corridas por clase. Se evalúa la mediana de sus p95: un pico aislado del runner no decide.
const RUNS = Number(process.env['PERF_RUNS'] ?? 3);
const LIMIT = 20;
// Umbral por palabra del operador <%, para tolerar errores de tipeo (BUS-02). La API tendrá que
// fijarlo igual: con 0.4 "bugia platino" deja de encontrar "Bujía".
const WORD_SIMILARITY_THRESHOLD = 0.3;
const MIN_FUZZY_WORD_LENGTH = 3;

const PRODUCT_COLUMNS = 'p.id, p.sku, p.name, b.name as brand, p.price_status, p.attributes';
const TEXT_QUERY = "plainto_tsquery('spanish', immutable_unaccent($2))";
const TRIGRAM_SCORE = 'word_similarity(lower(immutable_unaccent($2)), p.name_search)';
const TEXT_SCORE = `greatest(${TRIGRAM_SCORE}, ts_rank(p.name_tsv, ${TEXT_QUERY}))`;

// Forma que tiene que seguir el endpoint (docs/rendimiento-buscador.md, ADR-027 §8): las exactas
// primero y, debajo, las parciales siempre, con tope de PARTIAL_LIMIT. Las parciales se buscan
// después de las exactas, sin un OR entre los dos índices (evalúa word_similarity varias veces en
// cada coincidencia parcial y no entra en 300 ms), y no cuentan en las facetas. El trigrama exige
// que coincida cada palabra: con la frase entera, "filtro aseite" trae todos los filtros.
const PARTIAL_LIMIT = 10;

const fuzzyWords = (term: string) => {
  const words = term
    .trim()
    .split(/\s+/)
    .filter((word) => word.length >= MIN_FUZZY_WORD_LENGTH);
  return words.length > 0 ? words : [term];
};

const fuzzyCondition = (wordCount: number, firstParam: number) =>
  Array.from(
    { length: wordCount },
    (_, i) => `lower(immutable_unaccent($${firstParam + i}::text)) <% p.name_search`,
  ).join(' and ');

const matchesCte = (fuzzyMatch: string, extraFilter: string) => `
  exact as materialized (
    select p.id, p.brand_id, ${TEXT_SCORE} as score
    from product p
    where p.organization_id = $1 and p.status = 'ACTIVE'
      and p.name_tsv @@ ${TEXT_QUERY} ${extraFilter}
  ),
  partial as (
    select p.id, ${TRIGRAM_SCORE} as score
    from product p
    where p.organization_id = $1 and p.status = 'ACTIVE'
      and ${fuzzyMatch} ${extraFilter}
      and not exists (select 1 from exact e where e.id = p.id)
    order by score desc, p.id
    limit ${PARTIAL_LIMIT}
  )`;

// Las exactas de la página arriba y las parciales debajo, cada grupo en su orden.
const PAGE_COLUMNS = `
  select ${PRODUCT_COLUMNS}, m.score, m.partial
  from page m
  join product p on p.id = m.id
  left join brand b on b.id = p.brand_id
  order by m.partial, m.score desc, m.id`;
const PAGE_CTE = `
  page as (
    (select id, score, false as partial from exact order by score desc, id limit ${LIMIT})
    union all
    select id, score, true from partial
  )`;

// Solo las exactas: las parciales no cuentan en las facetas.
const FACETS_CTE = `
  facets as (
    select brand_id, count(*)::int as total from exact
    group by brand_id order by total desc limit 30
  )`;

interface TextFilter {
  sql: string;
  params: unknown[];
}

const NO_FILTER: TextFilter = { sql: '', params: [] };

const vehicleFilter = (model: string, year: number): TextFilter => ({
  sql: `
  and exists (
    select 1 from product_compatibility pc
    join vehicle v on v.id = pc.vehicle_id
    where pc.organization_id = $1 and pc.product_id = p.id
      and v.natural_key ~ ('\\m' || lower($3) || '\\M')
      and $4::smallint between v.year_from and v.year_to
  )`,
  params: [model, year],
});

const attributeFilter = (value: object): TextFilter => ({
  sql: 'and p.attributes @> $3::jsonb',
  params: [JSON.stringify(value)],
});

type Statement = readonly [sql: string, params: unknown[]];

function textStatement(
  org: string,
  term: string,
  filter: TextFilter = NO_FILTER,
  withFacets = false,
): Statement {
  const words = fuzzyWords(term);
  const cte = matchesCte(fuzzyCondition(words.length, 3 + filter.params.length), filter.sql);
  // Con facetas, una sola lectura de coincidencias para la página y los conteos.
  const sql = withFacets
    ? `with ${cte}, ${PAGE_CTE}, ${FACETS_CTE}
       select
         (select json_agg(row_to_json(x)) from (${PAGE_COLUMNS}) x) as items,
         (select json_agg(row_to_json(f)) from facets f) as facets`
    : `with ${cte}, ${PAGE_CTE} ${PAGE_COLUMNS}`;
  return [sql, [org, term, ...filter.params, ...words]];
}

const CODE_SQL = `
  select ${PRODUCT_COLUMNS}, c.type, c.code
  from product_code c
  join product p on p.organization_id = c.organization_id and p.id = c.product_id
  left join brand b on b.id = p.brand_id
  where c.organization_id = $1 and c.normalized_code like normalize_code($2) || '%'
  order by (c.normalized_code = normalize_code($2)) desc, c.normalized_code
  limit ${LIMIT}`;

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
  const text = (term: string, filter?: TextFilter, withFacets?: boolean): QueryCase => [
    textStatement(org, term, filter, withFacets),
  ];
  const vehicles = fixture.vehicles.slice(0, 40).map((v) => ({
    model: v.model,
    year: Math.floor((v.yearFrom + v.yearTo) / 2),
  }));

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
    { name: 'texto', cases: TEXT_TERMS.map((t) => text(t)) },
    { name: 'texto con errores de tipeo', cases: TYPO_TERMS.map((t) => text(t)) },
    {
      name: 'vehículo y año + texto',
      cases: vehicles.map((v) => text('filtro de aceite', vehicleFilter(v.model, v.year))),
    },
    {
      name: 'vehículo con errores de tipeo',
      cases: vehicles.map((v, i) =>
        text(TYPO_TERMS[i % TYPO_TERMS.length]!, vehicleFilter(v.model, v.year)),
      ),
    },
    {
      name: 'texto + atributo filtrable',
      cases: [
        text('amortiguador', attributeFilter({ eje: 'Delantero' })),
        text('bujia', attributeFilter({ rosca_mm: 14 })),
        text('alternador', attributeFilter({ amperaje: 90 })),
      ],
    },
    {
      name: 'texto + facetas',
      cases: TEXT_TERMS.map((t) => text(t, NO_FILTER, true)),
    },
    {
      name: 'sin resultados',
      cases: [statement(CODE_SQL, 'ZZZZ99999'), text('qwxz vvkj')],
    },
  ];
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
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
    pool = new pg.Pool({
      connectionString: db.url('app_rw'),
      max: CONCURRENCY,
      options: `-c pg_trgm.word_similarity_threshold=${WORD_SIMILARITY_THRESHOLD}`,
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

  it(`la mediana del p95 de ${RUNS} corridas queda bajo ${P95_LIMIT_MS} ms en cada clase y en el total`, async () => {
    const classes = buildClasses(fixture, org);
    const byClass = classes.map(() => ({
      p50: [] as number[],
      p95: [] as number[],
      p99: [] as number[],
    }));
    const p95TotalByRun: number[] = [];

    // Cada corrida recorre todas las clases, para que un pico del runner no caiga siempre en la misma.
    for (let run = 0; run < RUNS; run++) {
      const all: number[] = [];
      for (const [i, cls] of classes.entries()) {
        await measure(pool, cls, WARMUP_PER_CLASS);
        const latencies = await measure(pool, cls, SAMPLES_PER_CLASS);
        all.push(...latencies);
        byClass[i]!.p50.push(percentile(latencies, 50));
        byClass[i]!.p95.push(percentile(latencies, 95));
        byClass[i]!.p99.push(percentile(latencies, 99));
      }
      p95TotalByRun.push(percentile(all, 95));
    }

    const report = classes.map((cls, i) => ({
      clase: cls.name,
      muestras: SAMPLES_PER_CLASS,
      p50: Math.round(median(byClass[i]!.p50)),
      'p95 por corrida': byClass[i]!.p95.map((value) => Math.round(value)).join(' / '),
      p95: Math.round(median(byClass[i]!.p95)),
      p99: Math.round(median(byClass[i]!.p99)),
    }));
    const p95Total = median(p95TotalByRun);

    console.table(report);
    console.log(
      `Productos: ${PRODUCT_COUNT} · corridas: ${RUNS} · concurrencia: ${CONCURRENCY} · mediana del p95 total: ${p95Total.toFixed(1)} ms · límite: ${P95_LIMIT_MS} ms`,
    );

    const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
    if (summaryFile) {
      const lines = report.map(
        (row) =>
          `| ${row.clase} | ${row.muestras} | ${row.p50} | ${row['p95 por corrida']} | ${row.p95} | ${row.p99} | ${P95_LIMIT_MS - row.p95} |`,
      );
      appendFileSync(
        summaryFile,
        [
          `### Buscador con ${PRODUCT_COUNT} productos (SQL de referencia)`,
          '',
          `Mediana del p95 total: **${p95Total.toFixed(1)} ms** · límite: ${P95_LIMIT_MS} ms · ${RUNS} corridas · concurrencia: ${CONCURRENCY}`,
          '',
          '| Clase | Muestras por corrida | p50 (ms, mediana) | p95 por corrida (ms) | p95 (ms, mediana) | p99 (ms, mediana) | Margen (ms) |',
          '|---|---|---|---|---|---|---|',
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

    const search = ([sql, params]: Statement) =>
      pool.query<{ name: string; partial: boolean }>(sql, params);

    // ADR-027 §8: con 20 o más exactas, las parciales van debajo de todas ellas y con su tope.
    const many = await search(textStatement(org, 'filtro de aceite'));
    const flags = many.rows.map((row) => row.partial);
    const partials = flags.filter((partial) => partial).length;
    console.log(`"filtro de aceite": ${flags.length - partials} exactas y ${partials} parciales`);
    expect(flags.filter((partial) => !partial)).toHaveLength(LIMIT);
    expect(partials).toBeLessThanOrEqual(PARTIAL_LIMIT);
    expect(flags.slice(LIMIT).every((partial) => partial)).toBe(true);

    const typo = await search(textStatement(org, 'pastiya freno'));
    expect(typo.rows[0]?.name).toMatch(/^Pastilla de freno/);

    const lowSimilarityTypo = await search(textStatement(org, 'bugia platino'));
    expect(lowSimilarityTypo.rows[0]?.name).toMatch(/^Bujía/);

    const accent = await search(textStatement(org, 'bujia'));
    expect(accent.rows[0]?.name).toMatch(/^Bujía/);

    const byVehicle = await search(
      textStatement(org, 'filtro de aceite', vehicleFilter('corolla', 2010)),
    );
    expect(byVehicle.rows.length).toBeGreaterThan(0);

    const byVehicleWithTypo = await search(
      textStatement(org, 'filtro aseite', vehicleFilter('corolla', 2010)),
    );
    expect(byVehicleWithTypo.rows.length).toBeGreaterThan(0);
    expect(byVehicleWithTypo.rows[0]?.name).toMatch(/^Filtro de aceite/);
  });

  // Con el seed, ninguna búsqueda trae exactas y parciales a la vez. Se agregan, al final y sin
  // tocar la medición de arriba, 22 productos exactos para "quetzal zorzal" y 14 parecidos
  // ("quetzai zorzai"), que se parecen palabra por palabra pero no coinciden en el texto completo.
  it('con exactas y parciales en la misma consulta: exactas primero, tope de 10 y sin repetir', async () => {
    const owner = await db.connect('app_owner');
    try {
      await owner.query(
        `insert into product (organization_id, name)
         select $1::uuid, 'Quetzal zorzal repuesto de prueba ' || n from generate_series(1, 22) n
         union all
         select $1::uuid, 'Quetzai zorzai repuesto de prueba ' || n from generate_series(1, 14) n`,
        [org],
      );
    } finally {
      await owner.end();
    }
    const exactIds = new Set(
      (
        await pool.query<{ id: string }>(
          `select id from product where organization_id = $1 and name like 'Quetzal zorzal %'`,
          [org],
        )
      ).rows.map((row) => row.id),
    );
    expect(exactIds.size).toBe(22);

    const [sql, params] = textStatement(org, 'quetzal zorzal');
    const { rows } = await pool.query<{ id: string; name: string; partial: boolean }>(sql, params);
    const exact = rows.filter((row) => !row.partial);
    const partial = rows.filter((row) => row.partial);

    expect(exact).toHaveLength(LIMIT);
    expect(exact.every((row) => exactIds.has(row.id))).toBe(true);
    expect(partial).toHaveLength(PARTIAL_LIMIT);
    expect(partial.every((row) => row.name.startsWith('Quetzai zorzai'))).toBe(true);
    // Las exactas primero: ninguna parcial antes de la última exacta.
    expect(rows.findIndex((row) => row.partial)).toBe(LIMIT);
    // Una parcial nunca es un producto que ya es exacto, aunque no haya entrado en la página.
    expect(partial.some((row) => exactIds.has(row.id))).toBe(false);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });
});
