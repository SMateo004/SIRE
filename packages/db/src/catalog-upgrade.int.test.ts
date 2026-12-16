import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './index.js';
import { migrationsFolder, runMigrations } from './migrate.js';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

// 0013 sobre una base que ya existe: migraciones 0000–0012 con roles, usuarios y estaciones.
const MIGRATIONS_BEFORE_CATALOG = 13;
const EXISTING_TABLES = [
  'organization',
  'branch',
  'permission',
  'role',
  'role_permission',
  'app_user',
  'user_pin',
  'user_role_assignment',
  'workstation',
  'workstation_user',
] as const;
const CATALOG_TABLES = [
  'product',
  'product_code',
  'category',
  'brand',
  'unit',
  'vehicle',
  'product_compatibility',
  'product_equivalence',
  'attribute_definition',
  'attribute_definition_category',
];

type Fingerprints = Record<string, { total: number; digest: string }>;

// runMigrations llega hasta la última migración. 0017 agrega a cada organización dos roles de
// organización provisionales ("Consulta de catálogo" y "Clientes") con un permiso cada uno: son
// filas nuevas, no cambios a las existentes, y se dejan fuera de la huella para comparar lo que ya
// estaba. Antes de 0012 no existe la columna provisional, así que el filtro va por nombre.
const COMPANION_ROLES = `select id from role where scope = 'ORGANIZATION' and system_key is null
  and lower(name) in ('consulta de catálogo', 'clientes')`;
// Igual con los permisos que agregan migraciones posteriores (0020: caja.cerrar; 0030: transferencia.ver; 0023:
// importacion.revertir), y sus filas en ADMIN.
const LATER_PERMISSIONS = `('caja.cerrar', 'importacion.revertir', 'transferencia.ver', 'transferencia.resolver')`;
const ONLY_EXISTING: Partial<Record<(typeof EXISTING_TABLES)[number], string>> = {
  role: `where t.id not in (${COMPANION_ROLES})`,
  role_permission: `where t.role_id not in (${COMPANION_ROLES})
    and t.permission_key not in ${LATER_PERMISSIONS}`,
  permission: `where t.key not in ${LATER_PERMISSIONS}`,
};

async function fingerprint(client: pg.Client): Promise<Fingerprints> {
  const result: Fingerprints = {};
  for (const table of EXISTING_TABLES) {
    // Sin las columnas que agrega 0033 (organization y app_user): se compara lo que ya estaba.
    const { rows } = await client.query<{ total: number; digest: string }>(
      `select count(*)::int as total, md5(coalesce(string_agg(row, '|' order by row), '')) as digest
       from (select (to_jsonb(t) - 'business_type' - 'is_support'
              ${table === 'organization' ? "- 'status'" : ''})::text as row
             from ${table} t ${ONLY_EXISTING[table] ?? ''}) s`,
    );
    result[table] = rows[0]!;
  }
  return result;
}

async function seedExistingData(client: pg.Client): Promise<string> {
  const one = async (sql: string, params: unknown[] = []) =>
    (await client.query<{ id: string }>(`${sql} returning id`, params)).rows[0]!.id;
  const hash = () => randomBytes(32).toString('hex');

  const org = await one("insert into organization (name, slug) values ('Repuestos', 'repuestos')");
  const central = await one(
    "insert into branch (organization_id, code, name, is_central) values ($1, 'CEN', 'Central', true)",
    [org],
  );
  const north = await one(
    "insert into branch (organization_id, code, name) values ($1, 'NOR', 'Norte')",
    [org],
  );
  const admin = await one(
    "insert into role (organization_id, name, scope, system_key) values ($1, 'Administrador', 'ORGANIZATION', 'ADMIN')",
    [org],
  );
  const seller = await one(
    "insert into role (organization_id, name, scope) values ($1, 'Vendedor', 'BRANCH')",
    [org],
  );
  await client.query(
    'insert into role_permission (role_id, permission_key) select $1, key from permission',
    [admin],
  );
  await client.query(
    "insert into role_permission (role_id, permission_key) values ($1, 'producto.ver')",
    [seller],
  );
  const owner = await one(
    "insert into app_user (organization_id, username, full_name, password_hash, status) values ($1, 'duena', 'Dueña', $2, 'ACTIVE')",
    [org, hash()],
  );
  const employee = await one(
    "insert into app_user (organization_id, username, full_name, password_hash) values ($1, 'vendedor1', 'Vendedor Uno', $2)",
    [org, hash()],
  );
  await client.query('insert into user_pin (user_id, pin_hash) values ($1, $2)', [
    employee,
    hash(),
  ]);
  await client.query(
    'insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, null), ($3, $4, $5)',
    [owner, admin, employee, seller, north],
  );
  const workstation = await one(
    "insert into workstation (organization_id, branch_id, name, registered_by) values ($1, $2, 'Caja 1', $3)",
    [org, central, owner],
  );
  await client.query('insert into workstation_user (workstation_id, user_id) values ($1, $2)', [
    workstation,
    employee,
  ]);
  return org;
}

describe('0013 sobre una base existente', () => {
  let db: TestDatabase;
  let owner: pg.Client;
  let org: string;
  let before: Fingerprints;
  let partial: string;

  beforeAll(async () => {
    db = await startTestDatabase();
    partial = mkdtempSync(join(tmpdir(), 'sisrep-mig-'));
    cpSync(migrationsFolder, partial, { recursive: true });
    const journalPath = join(partial, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
    journal.entries = journal.entries.slice(0, MIGRATIONS_BEFORE_CATALOG);
    writeFileSync(journalPath, JSON.stringify(journal));

    const { db: ownerDb, pool } = createDatabase(db.url('app_owner'));
    try {
      await migrate(ownerDb, { migrationsFolder: partial });
    } finally {
      await pool.end();
    }
    owner = await db.connect('app_owner');
    org = await seedExistingData(owner);
    before = await fingerprint(owner);
  });

  afterAll(async () => {
    await owner?.end();
    await db?.container.stop();
    if (partial) rmSync(partial, { recursive: true, force: true });
  });

  it('parte sin catálogo y con datos en todas las tablas sembradas', async () => {
    const { rows } = await owner.query<{ total: number }>(
      "select count(*)::int as total from pg_tables where schemaname = 'public' and tablename = any($1)",
      [CATALOG_TABLES],
    );
    expect(rows[0]!.total).toBe(0);
    for (const table of EXISTING_TABLES) expect(before[table]!.total).toBeGreaterThan(0);
  });

  it('aplica 0013, no toca lo existente y queda registrada una sola vez', async () => {
    await runMigrations(db.url('app_owner'));
    expect(await fingerprint(owner)).toEqual(before);
    // Lo único nuevo en role y role_permission son los dos roles de 0017, con un permiso cada uno.
    const added = await owner.query<{ name: string; keys: string[] }>(
      `select r.name, array_agg(p.permission_key order by p.permission_key) as keys
         from role r join role_permission p on p.role_id = r.id
        where r.id in (${COMPANION_ROLES}) group by r.name order by r.name`,
    );
    expect(added.rows).toEqual([
      { name: 'Clientes', keys: ['cliente.gestionar'] },
      { name: 'Consulta de catálogo', keys: ['producto.ver'] },
    ]);

    await runMigrations(db.url('app_owner'));
    const { rows } = await owner.query<{ total: number }>(
      'select count(*)::int as total from drizzle.__drizzle_migrations',
    );
    // runMigrations aplica 0013 y las que vinieron después (0014, inventario y compras): todas una vez.
    const journal = JSON.parse(
      readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: unknown[] };
    expect(journal.entries.length).toBeGreaterThan(MIGRATIONS_BEFORE_CATALOG);
    expect(rows[0]!.total).toBe(journal.entries.length);

    const tables = await owner.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and tablename = any($1)",
      [CATALOG_TABLES],
    );
    expect(tables.rows.map((r) => r.tablename).sort()).toEqual([...CATALOG_TABLES].sort());
  });

  it('app_rw usa el catálogo sobre la organización existente y no puede borrar productos', async () => {
    const rw = await db.connect('app_rw');
    try {
      const { rows } = await rw.query<{ id: string; sku: string }>(
        "insert into product (organization_id, name) values ($1, 'Filtro de aceite') returning id, sku",
        [org],
      );
      expect(rows[0]!.sku).toMatch(/^SIS-\d{7,}$/);
      await expect(rw.query('delete from product where id = $1', [rows[0]!.id])).rejects.toThrow(
        /permission/,
      );
    } finally {
      await rw.end();
    }
  });
});
