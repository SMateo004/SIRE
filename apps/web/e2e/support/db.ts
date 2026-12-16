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

/**
 * Producto de catálogo con zona y precio aprobado, sin stock, como lo deja el importador. El alta
 * guiada de la pantalla siempre carga stock inicial, así que un producto sin stock sale de aquí.
 */
export function addCatalogProduct(name: string, branchCode: string, zone: string, price: string) {
  sql(
    `insert into location (organization_id, branch_id, code)
     select b.organization_id, b.id, $2 from branch b where b.code = $1
     on conflict do nothing`,
    [branchCode, zone],
  );
  sql(
    `with p as (
       insert into product (organization_id, name, price_status)
       select id, $1, 'SELLABLE' from organization
       returning id, organization_id
     ), placed as (
       insert into product_branch (organization_id, product_id, branch_id, location_id)
       select p.organization_id, p.id, b.id, l.id
       from p join branch b on b.code = $2 join location l on l.branch_id = b.id and l.code = $3
     )
     insert into price_history (organization_id, product_id, price, reason, approved_by_user_id)
     select p.organization_id, p.id, $4, 'E2E: producto de catálogo sin stock',
            (select id from app_user where username = 'admin')
     from p`,
    [name, branchCode, zone, price],
  );
}

/**
 * Stock inicial de un producto que ya tiene zona en la sucursal, con su costo (saldo y promedio),
 * como lo dejaría el importador. La web no carga stock con costo fuera de una compra o del alta
 * guiada. Solo para preparar datos.
 */
export function addStock(productName: string, branchCode: string, quantity: number, cost: string) {
  sql(
    `with target as (
       select pb.organization_id, pb.product_id, pb.branch_id, pb.location_id
       from product_branch pb
       join product p on p.id = pb.product_id and p.name = $1
       join branch b on b.id = pb.branch_id and b.code = $2
     ), cost as (
       insert into product_cost (organization_id, product_id, branch_id, average_cost)
       select organization_id, product_id, branch_id, $4::numeric from target
       on conflict (product_id, branch_id) do update set average_cost = excluded.average_cost
     )
     insert into stock_movement (organization_id, branch_id, product_id, location_id, type,
                                 quantity, unit_cost, reason, user_id)
     select organization_id, branch_id, product_id, location_id, 'INITIAL_STOCK', $3::numeric,
            $4::numeric, 'E2E: stock inicial', (select id from app_user where username = 'admin')
     from target`,
    [productName, branchCode, quantity, cost],
  );
}
