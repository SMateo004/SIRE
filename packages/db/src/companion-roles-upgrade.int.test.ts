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

// 0017 sobre una base que ya existe (migraciones 0000–0016): el Vendedor y el Almacenista provisionales
// traían producto.ver (y el Vendedor cliente.gestionar) en su rol de sucursal, donde no tenían efecto.
const MIGRATIONS_BEFORE_COMPANIONS = 17;

describe('0017 sobre una base existente', () => {
  let db: TestDatabase;
  let owner: pg.Client;
  let partial: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    db = await startTestDatabase();
    partial = mkdtempSync(join(tmpdir(), 'sisrep-mig-'));
    cpSync(migrationsFolder, partial, { recursive: true });
    const journalPath = join(partial, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
    journal.entries = journal.entries.slice(0, MIGRATIONS_BEFORE_COMPANIONS);
    writeFileSync(journalPath, JSON.stringify(journal));
    const { db: ownerDb, pool } = createDatabase(db.url('app_owner'));
    try {
      await migrate(ownerDb, { migrationsFolder: partial });
    } finally {
      await pool.end();
    }

    owner = await db.connect('app_owner');
    const one = async (sql: string, params: unknown[] = []) =>
      (await owner.query<{ id: string }>(`${sql} returning id`, params)).rows[0]!.id;
    const hash = () => randomBytes(32).toString('hex');
    ids.org = await one("insert into organization (name, slug) values ('Repuestos', 'repuestos')");
    ids.branch = await one(
      "insert into branch (organization_id, code, name) values ($1, 'SC1', 'Norte')",
      [ids.org],
    );
    ids.seller = await one(
      "insert into role (organization_id, name, scope, provisional) values ($1, 'Vendedor', 'BRANCH', true)",
      [ids.org],
    );
    ids.warehouse = await one(
      "insert into role (organization_id, name, scope, provisional) values ($1, 'Almacenista', 'BRANCH', true)",
      [ids.org],
    );
    // Un rol de sucursal creado por el admin (no provisional): la migración no lo toca.
    ids.custom = await one(
      "insert into role (organization_id, name, scope) values ($1, 'Caja', 'BRANCH')",
      [ids.org],
    );
    await owner.query(
      `insert into role_permission (role_id, permission_key) values
         ($1, 'stock.ver'), ($1, 'venta.crear'), ($1, 'producto.ver'), ($1, 'cliente.gestionar'),
         ($2, 'stock.ver'), ($2, 'compra.recepcionar'), ($2, 'producto.ver'),
         ($3, 'venta.crear'), ($3, 'producto.ver')`,
      [ids.seller, ids.warehouse, ids.custom],
    );
    const user = (name: string) =>
      one(
        'insert into app_user (organization_id, username, full_name, password_hash) values ($1, $2, $2, $3)',
        [ids.org, name, hash()],
      );
    ids.sellerUser = await user('vendedor1');
    ids.warehouseUser = await user('almacen1');
    ids.customUser = await user('caja1');
    await owner.query(
      `insert into user_role_assignment (user_id, role_id, branch_id) values
         ($1, $2, $7), ($3, $4, $7), ($5, $6, $7)`,
      [
        ids.sellerUser,
        ids.seller,
        ids.warehouseUser,
        ids.warehouse,
        ids.customUser,
        ids.custom,
        ids.branch,
      ],
    );
  });

  afterAll(async () => {
    await owner?.end();
    await db?.container.stop();
    if (partial) rmSync(partial, { recursive: true, force: true });
  });

  const permVersion = async (id: string) =>
    (await owner.query<{ v: number }>('select perm_version as v from app_user where id = $1', [id]))
      .rows[0]!.v;
  const keysOf = async (roleId: string) =>
    (
      await owner.query<{ k: string }>(
        'select permission_key as k from role_permission where role_id = $1 order by 1',
        [roleId],
      )
    ).rows.map((r) => r.k);

  it('mueve los permisos de organización a roles de organización y los asigna', async () => {
    const before = {
      seller: await permVersion(ids.sellerUser!),
      custom: await permVersion(ids.customUser!),
    };
    await runMigrations(db.url('app_owner'));
    await runMigrations(db.url('app_owner'));

    const roles = await owner.query<{ id: string; name: string; scope: string }>(
      "select id, name, scope from role where organization_id = $1 and provisional and scope = 'ORGANIZATION' order by name",
      [ids.org],
    );
    expect(roles.rows.map((r) => r.name)).toEqual(['Clientes', 'Consulta de catálogo']);
    const [customers, catalog] = roles.rows;
    expect(await keysOf(catalog!.id)).toEqual(['producto.ver']);
    expect(await keysOf(customers!.id)).toEqual(['cliente.gestionar']);

    expect(await keysOf(ids.seller!)).toEqual(['stock.ver', 'venta.crear']);
    expect(await keysOf(ids.warehouse!)).toEqual(['compra.recepcionar', 'stock.ver']);
    // Un rol del admin queda como estaba.
    expect(await keysOf(ids.custom!)).toEqual(['producto.ver', 'venta.crear']);

    const assigned = async (userId: string) =>
      (
        await owner.query<{ name: string; branch_id: string | null }>(
          `select r.name, a.branch_id from user_role_assignment a join role r on r.id = a.role_id
            where a.user_id = $1 order by r.name`,
          [userId],
        )
      ).rows;
    expect(await assigned(ids.sellerUser!)).toEqual([
      { name: 'Clientes', branch_id: null },
      { name: 'Consulta de catálogo', branch_id: null },
      { name: 'Vendedor', branch_id: ids.branch },
    ]);
    expect(await assigned(ids.warehouseUser!)).toEqual([
      { name: 'Almacenista', branch_id: ids.branch },
      { name: 'Consulta de catálogo', branch_id: null },
    ]);
    expect(await assigned(ids.customUser!)).toEqual([{ name: 'Caja', branch_id: ids.branch }]);

    expect(await permVersion(ids.sellerUser!)).toBe(before.seller + 1);
    expect(await permVersion(ids.customUser!)).toBe(before.custom);
  });
});
