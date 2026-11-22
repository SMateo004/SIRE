import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Datos que la web todavía no puede cargar (margen mínimo global, interruptor de la alerta,
// equivalencias, muchas filas de stock): SQL directo contra la base de los E2E, con el mismo usuario
// de la API (DATABASE_URL de scripts/e2e-db.sh). Solo para preparar datos, nunca para comprobar.

const DB_DIR = fileURLToPath(new URL('../../../../packages/db/', import.meta.url));

const RUNNER = `
const pg = require('pg');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
client.connect()
  .then(() => client.query(process.env.E2E_SQL, JSON.parse(process.env.E2E_PARAMS)))
  .then((result) => { process.stdout.write(JSON.stringify(result.rows)); return client.end(); })
  .catch((error) => { process.stderr.write(String(error.message)); process.exit(1); });
`;

export function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): T[] {
  if (!process.env['DATABASE_URL']) throw new Error('Falta DATABASE_URL (scripts/e2e-db.sh).');
  const output = execFileSync(process.execPath, ['-e', RUNNER], {
    cwd: DB_DIR,
    encoding: 'utf8',
    env: { ...process.env, E2E_SQL: text, E2E_PARAMS: JSON.stringify(params) },
  });
  return JSON.parse(output || '[]') as T[];
}

/** Margen mínimo global y el interruptor de la alerta, en la única organización del seed. */
export function setMarginRules(globalMinMargin: string, requiresAuthorization: boolean) {
  sql(
    `insert into margin_policy (organization_id, level, min_margin)
     select o.id, 'GLOBAL', $1::numeric from organization o
     where not exists (select 1 from margin_policy m where m.organization_id = o.id and m.level = 'GLOBAL')`,
    [globalMinMargin],
  );
  sql(`update margin_policy set min_margin = $1::numeric where level = 'GLOBAL'`, [
    globalMinMargin,
  ]);
  sql(
    `insert into organization_setting (organization_id, key, value)
     select id, 'sales.below_margin_requires_authorization', to_jsonb($1::boolean) from organization
     on conflict (organization_id, key) do update set value = excluded.value`,
    [requiresAuthorization],
  );
}

/** Equivalencia entre dos productos por nombre, como la cargaría el importador. */
export function makeEquivalent(nameA: string, nameB: string, type: 'IDENTICAL' | 'ALTERNATIVE') {
  sql(
    `insert into product_equivalence (organization_id, product_a_id, product_b_id, type)
     select a.organization_id, least(a.id, b.id), greatest(a.id, b.id), $3::equivalence_type
     from product a, product b where a.name = $1 and b.name = $2`,
    [nameA, nameB, type],
  );
}

/** `count` productos con zona en la sucursal: GET /stock tiene que pasar de una página. */
export function addStockRows(branchCode: string, prefix: string, count: number) {
  sql(
    `with loc as (
       insert into location (organization_id, branch_id, code)
       select b.organization_id, b.id, 'E2E-' || $2 from branch b where b.code = $1
       returning id, organization_id, branch_id
     ), p as (
       insert into product (organization_id, name)
       select loc.organization_id, $2 || ' ' || lpad(g::text, 3, '0') from loc, generate_series(1, $3) g
       returning id, organization_id
     )
     insert into product_branch (organization_id, product_id, branch_id, location_id)
     select p.organization_id, p.id, loc.branch_id, loc.id from p, loc`,
    [branchCode, prefix, count],
  );
}

/** Una categoría de primer nivel (la web todavía no tiene pantalla de categorías). */
export function addCategory(name: string) {
  sql(`insert into category (organization_id, name) select id, $1 from organization`, [name]);
}
