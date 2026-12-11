import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './index.js';
import { migrationsFolder, resetDatabase, runMigrations } from './migrate.js';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

const EXPECTED_TABLES = [
  'app_user',
  'attribute_definition',
  'attribute_definition_category',
  'audit_event',
  'auth_session',
  'branch',
  'brand',
  'cash_close',
  'category',
  'cost_history',
  'document_counter',
  'idempotency_key',
  'import_apply_job',
  'import_batch',
  'import_batch_row',
  'import_row_issue',
  'location',
  'login_attempt',
  'margin_policy',
  'mfa_attempt',
  'notification',
  'organization',
  'organization_setting',
  'permission',
  'platform_admin',
  'platform_admin_mfa',
  'platform_audit_event',
  'platform_recovery_code',
  'platform_refresh_token',
  'platform_session',
  'price_history',
  'product',
  'product_branch',
  'product_code',
  'product_compatibility',
  'product_cost',
  'product_equivalence',
  'purchase',
  'purchase_extra_cost',
  'purchase_item',
  'quote',
  'quote_item',
  'refresh_token',
  'role',
  'role_permission',
  'sale',
  'sale_item',
  'sale_payment',
  'sale_return',
  'sale_return_item',
  'stock_balance',
  'stock_movement',
  'tax_rule',
  'transfer',
  'transfer_difference',
  'transfer_item',
  'unit',
  'user_mfa',
  'user_mfa_recovery_code',
  'user_pin',
  'user_role_assignment',
  'vehicle',
  'workstation',
  'workstation_user',
];

async function withClient<T>(
  db: TestDatabase,
  role: 'app_owner' | 'app_rw',
  fn: (c: pg.Client) => Promise<T>,
) {
  const client = await db.connect(role);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function insertOrganization(c: pg.Client, name = 'Repuestos Demo'): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    'insert into organization (name) values ($1) returning id',
    [name],
  );
  return rows[0]!.id;
}

async function insertAuditEvent(c: pg.Client, organizationId: string): Promise<void> {
  await c.query(
    `insert into audit_event (organization_id, category, action, entity_type, entity_id)
     values ($1, 'domain', 'test.created', 'test', '1')`,
    [organizationId],
  );
}

interface RbacFixture {
  orgId: string;
  otherOrgId: string;
  branchId: string;
  otherBranchId: string;
  userId: string;
  otherUserId: string;
  orgRoleId: string;
  branchRoleId: string;
  adminRoleId: string;
}

async function insertRbacFixture(c: pg.Client): Promise<RbacFixture> {
  const one = async (text: string, values: unknown[]) =>
    (await c.query<{ id: string }>(text, values)).rows[0]!.id;
  const orgId = await insertOrganization(c, 'Org RBAC');
  const otherOrgId = await insertOrganization(c, 'Otra org');
  const branchSql =
    "insert into branch (organization_id, code, name) values ($1, $2, 'Sucursal') returning id";
  const userSql =
    "insert into app_user (organization_id, username, full_name, password_hash) values ($1, $2, 'X', 'h') returning id";
  const roleSql =
    'insert into role (organization_id, name, scope, system_key) values ($1, $2, $3, $4) returning id';
  return {
    orgId,
    otherOrgId,
    branchId: await one(branchSql, [orgId, 'R1']),
    otherBranchId: await one(branchSql, [otherOrgId, 'R1']),
    userId: await one(userSql, [orgId, 'rbac']),
    otherUserId: await one(userSql, [otherOrgId, 'rbac']),
    orgRoleId: await one(roleSql, [orgId, 'Supervisor', 'ORGANIZATION', null]),
    branchRoleId: await one(roleSql, [orgId, 'Cajero', 'BRANCH', null]),
    adminRoleId: await one(roleSql, [orgId, 'Admin', 'ORGANIZATION', 'ADMIN']),
  };
}

const assignSql =
  'insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, $3)';

// Vuelve a una base vacía con solo las primeras migraciones. Borra todo lo anterior.
async function migrateFirst(db: TestDatabase, entries: number): Promise<void> {
  const partial = mkdtempSync(join(tmpdir(), 'sisrep-mig-'));
  try {
    cpSync(migrationsFolder, partial, { recursive: true });
    const journalPath = join(partial, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
    journal.entries = journal.entries.slice(0, entries);
    writeFileSync(journalPath, JSON.stringify(journal));

    await withClient(db, 'app_owner', (c) =>
      c.query('DROP SCHEMA drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;'),
    );
    const { db: ownerDb, pool } = createDatabase(db.url('app_owner'));
    try {
      await migrate(ownerDb, { migrationsFolder: partial });
    } finally {
      await pool.end();
    }
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

describe('esquema base (migraciones 0000–0004)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
    await runMigrations(db.url('app_owner'));
  });

  afterAll(async () => {
    await db?.container.stop();
  });

  it('crea todas las tablas de 0A y de 0B.1', async () => {
    const tables = await withClient(db, 'app_owner', async (c) => {
      const { rows } = await c.query<{ tablename: string }>(
        "select tablename from pg_tables where schemaname = 'public' order by 1",
      );
      return rows.map((r) => r.tablename);
    });
    expect(tables).toEqual(EXPECTED_TABLES);
  });

  it('aplicar las migraciones de nuevo no cambia nada', async () => {
    await expect(runMigrations(db.url('app_owner'))).resolves.toBeUndefined();
  });

  it('uuid_generate_v7 genera UUID versión 7, ordenados por tiempo', async () => {
    const ids = await withClient(db, 'app_rw', async (c) => {
      const a = await c.query<{ id: string }>('select uuid_generate_v7() as id');
      await c.query('select pg_sleep(0.002)');
      const b = await c.query<{ id: string }>('select uuid_generate_v7() as id');
      return [a.rows[0]!.id, b.rows[0]!.id];
    });
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(ids[0]! < ids[1]!).toBe(true);
  });

  it('immutable_unaccent quita tildes y eñes', async () => {
    const value = await withClient(db, 'app_rw', async (c) => {
      const { rows } = await c.query<{ v: string }>(
        "select immutable_unaccent('Bujía Ñandú') as v",
      );
      return rows[0]!.v;
    });
    expect(value).toBe('Bujia Nandu');
  });

  // ADR-002/ADR-004: numeric nunca se convierte a number de JavaScript (no pierde precisión).
  it('Drizzle devuelve numeric como string, con todos sus decimales', async () => {
    const { db: drizzleDb, pool } = createDatabase(db.url('app_rw'));
    try {
      const result = await drizzleDb.execute<{ small: unknown; big: unknown }>(
        sql`select 0.000001::numeric(18,6) as small, 99999999999.99::numeric(14,2) as big`,
      );
      expect(result.rows[0]).toEqual({ small: '0.000001', big: '99999999999.99' });
    } finally {
      await pool.end();
    }
  });

  it('app_rw sigue sin poder crear objetos después de migrar', async () => {
    await withClient(db, 'app_rw', async (c) => {
      await expect(c.query('create table intruso (id int)')).rejects.toThrow(/permission denied/);
    });
  });

  it('app_rw lee y escribe en las tablas operativas', async () => {
    await withClient(db, 'app_rw', async (c) => {
      const orgId = await insertOrganization(c);
      await c.query(
        "insert into branch (organization_id, code, name) values ($1, 'SC1', 'Sucursal 1')",
        [orgId],
      );
      const { rows } = await c.query<{ n: string }>(
        'select count(*) as n from branch where organization_id = $1',
        [orgId],
      );
      expect(rows[0]!.n).toBe('1');
    });
  });

  it('solo puede haber una sucursal central por organización', async () => {
    await withClient(db, 'app_rw', async (c) => {
      const orgId = await insertOrganization(c, 'Org central');
      await c.query(
        "insert into branch (organization_id, code, name, is_central) values ($1, 'C1', 'Central', true)",
        [orgId],
      );
      await expect(
        c.query(
          "insert into branch (organization_id, code, name, is_central) values ($1, 'C2', 'Otra central', true)",
          [orgId],
        ),
      ).rejects.toMatchObject({ code: '23505' });
    });
  });

  it('el slug de la organización es único, obligatorio y en minúsculas con guiones (0004, 0033)', async () => {
    await withClient(db, 'app_rw', async (c) => {
      await c.query("insert into organization (name, slug) values ('Con slug', 'repuestos-sc')");
      await c.query("insert into organization (name) values ('Sin slug'), ('Sin slug 2')");
      await expect(
        c.query("insert into organization (name, slug) values ('Otra', 'repuestos-sc')"),
      ).rejects.toMatchObject({ code: '23505' });
      for (const bad of ['Mayus', '-guion', 'guion-', 'a', 'con espacio']) {
        await expect(
          c.query('insert into organization (name, slug) values ($1, $2)', ['X', bad]),
        ).rejects.toMatchObject({ code: '23514' });
      }
    });
  });

  it('updated_at lo actualiza el trigger', async () => {
    await withClient(db, 'app_rw', async (c) => {
      const orgId = await insertOrganization(c, 'Org updated_at');
      const before = await c.query<{ updated_at: Date }>(
        'select updated_at from organization where id = $1',
        [orgId],
      );
      await c.query('select pg_sleep(0.01)');
      await c.query("update organization set name = 'Renombrada' where id = $1", [orgId]);
      const after = await c.query<{ updated_at: Date }>(
        'select updated_at from organization where id = $1',
        [orgId],
      );
      expect(after.rows[0]!.updated_at.getTime()).toBeGreaterThan(
        before.rows[0]!.updated_at.getTime(),
      );
    });
  });

  describe('audit_event es de solo inserción (ADR-007)', () => {
    let orgId: string;

    beforeAll(async () => {
      orgId = await withClient(db, 'app_rw', async (c) => {
        const id = await insertOrganization(c, 'Org auditoría');
        await insertAuditEvent(c, id);
        return id;
      });
    });

    it.each([
      ["update audit_event set action = 'x'"],
      ['delete from audit_event'],
      ['truncate audit_event'],
    ])('app_rw no puede: %s', async (statement) => {
      await withClient(db, 'app_rw', async (c) => {
        await expect(c.query(statement)).rejects.toThrow(/permission denied/);
      });
    });

    it.each([
      ["update audit_event set action = 'x'"],
      ['delete from audit_event'],
      ['truncate audit_event cascade'],
    ])('ni siquiera app_owner puede: %s', async (statement) => {
      await withClient(db, 'app_owner', async (c) => {
        await expect(c.query(statement)).rejects.toThrow(/solo inserción/);
      });
    });

    it('el evento sigue intacto', async () => {
      const n = await withClient(db, 'app_rw', async (c) => {
        const { rows } = await c.query<{ n: string }>(
          "select count(*) as n from audit_event where organization_id = $1 and action = 'test.created'",
          [orgId],
        );
        return rows[0]!.n;
      });
      expect(n).toBe('1');
    });
  });

  describe('RBAC por alcance y estaciones (0003, ADR-006 y ADR-018)', () => {
    let f: RbacFixture;

    beforeAll(async () => {
      f = await withClient(db, 'app_rw', insertRbacFixture);
    });

    it('siembra los permisos con su alcance (49 de 0003, caja.cerrar de 0020, importacion.revertir de 0023, transferencia.ver de 0030 y transferencia.resolver de 0031)', async () => {
      const rows = await withClient(db, 'app_rw', async (c) => {
        const r = await c.query<{ scope: string; n: string }>(
          'select scope, count(*) as n from permission group by scope order by scope',
        );
        return r.rows;
      });
      expect(rows).toEqual([
        { scope: 'ORGANIZATION', n: '31' },
        { scope: 'BRANCH', n: '22' },
      ]);
    });

    it('un rol ORGANIZATION se asigna sin sucursal y uno BRANCH con sucursal', async () => {
      await withClient(db, 'app_rw', async (c) => {
        await expect(c.query(assignSql, [f.userId, f.orgRoleId, f.branchId])).rejects.toThrow(
          /sin sucursal/,
        );
        await expect(c.query(assignSql, [f.userId, f.branchRoleId, null])).rejects.toThrow(
          /con sucursal/,
        );
        await c.query(assignSql, [f.userId, f.orgRoleId, null]);
        await c.query(assignSql, [f.userId, f.branchRoleId, f.branchId]);
      });
    });

    it('no admite asignaciones duplicadas, tampoco con la sucursal nula', async () => {
      await withClient(db, 'app_rw', async (c) => {
        await expect(c.query(assignSql, [f.userId, f.orgRoleId, null])).rejects.toMatchObject({
          code: '23505',
        });
        await expect(
          c.query(assignSql, [f.userId, f.branchRoleId, f.branchId]),
        ).rejects.toMatchObject({ code: '23505' });
      });
    });

    it('no admite asignaciones que crucen organizaciones', async () => {
      await withClient(db, 'app_rw', async (c) => {
        await expect(c.query(assignSql, [f.otherUserId, f.orgRoleId, null])).rejects.toThrow(
          /organizaciones distintas/,
        );
        await expect(
          c.query(assignSql, [f.userId, f.branchRoleId, f.otherBranchId]),
        ).rejects.toThrow(/otra organización/);
      });
    });

    it('un rol con asignaciones no cambia de alcance', async () => {
      await withClient(db, 'app_rw', async (c) => {
        await expect(
          c.query("update role set scope = 'BRANCH' where id = $1", [f.orgRoleId]),
        ).rejects.toThrow(/con asignaciones/);
      });
    });

    it('ADMIN no se borra ni cambia de clave o de alcance, y es único por organización', async () => {
      await withClient(db, 'app_rw', async (c) => {
        await expect(c.query('delete from role where id = $1', [f.adminRoleId])).rejects.toThrow(
          /no se puede borrar/,
        );
        await expect(
          c.query('update role set system_key = null where id = $1', [f.adminRoleId]),
        ).rejects.toThrow(/clave de sistema/);
        await expect(
          c.query("update role set scope = 'BRANCH' where id = $1", [f.adminRoleId]),
        ).rejects.toMatchObject({ code: '23514' });
        await expect(
          c.query(
            "insert into role (organization_id, name, scope, system_key) values ($1, 'Admin 2', 'ORGANIZATION', 'ADMIN')",
            [f.orgId],
          ),
        ).rejects.toMatchObject({ code: '23505' });
        await expect(
          c.query(
            "insert into role (organization_id, name, scope, system_key) values ($1, 'Admin S', 'BRANCH', 'ADMIN')",
            [f.otherOrgId],
          ),
        ).rejects.toMatchObject({ code: '23514' });
        await expect(
          c.query(
            "insert into role (organization_id, name, scope, system_key) values ($1, 'Otro', 'ORGANIZATION', 'OTRO')",
            [f.orgId],
          ),
        ).rejects.toMatchObject({ code: '23514' });
        // El nombre sí se puede editar.
        await c.query("update role set name = 'Administración' where id = $1", [f.adminRoleId]);
      });
    });

    it('workstation: nombre único por sucursal, token único y todo de la misma organización', async () => {
      await withClient(db, 'app_rw', async (c) => {
        const insert = (orgId: string, branchId: string, name: string, token: Buffer | null) =>
          c.query<{ id: string }>(
            `insert into workstation (organization_id, branch_id, name, token_hash, registered_by)
             values ($1, $2, $3, $4, $5) returning id`,
            [orgId, branchId, name, token, f.userId],
          );
        const token = Buffer.alloc(32, 1);
        const { rows } = await insert(f.orgId, f.branchId, 'Caja 1', token);
        await expect(insert(f.orgId, f.branchId, 'CAJA 1', null)).rejects.toMatchObject({
          code: '23505',
        });
        await expect(insert(f.orgId, f.branchId, 'Caja 2', token)).rejects.toMatchObject({
          code: '23505',
        });
        await expect(insert(f.orgId, f.otherBranchId, 'Caja 3', null)).rejects.toThrow(
          /misma organización/,
        );

        const allow = 'insert into workstation_user (workstation_id, user_id) values ($1, $2)';
        await c.query(allow, [rows[0]!.id, f.userId]);
        await expect(c.query(allow, [rows[0]!.id, f.otherUserId])).rejects.toThrow(
          /otra organización/,
        );
      });
    });
  });

  // Una base de desarrollo con el seed de 0A.5 (roles con is_system) migra a 0003 sin error.
  // Borra todo lo anterior, igual que el test siguiente.
  it('0003 rellena scope y system_key de los roles existentes desde is_system', async () => {
    await migrateFirst(db, 3);
    await withClient(db, 'app_owner', async (c) => {
      const orgId = await insertOrganization(c, 'Org 0A.5');
      await c.query(
        "insert into role (organization_id, name, is_system) values ($1, 'Admin', true), ($1, 'Vendedor', false)",
        [orgId],
      );
    });

    await runMigrations(db.url('app_owner'));
    const roles = await withClient(db, 'app_rw', async (c) => {
      const r = await c.query<Record<string, unknown>>(
        `select r.name, r.scope, r.system_key,
                (select count(*) from role_permission rp where rp.role_id = r.id)::int as permissions
         from role r order by r.name`,
      );
      return r.rows;
    });
    // Vendedor llega con 0 permisos por 0003 y recibe los suyos en 0012, que además crea Almacenista.
    // runMigrations sigue hasta la última: desde 0017, producto.ver y cliente.gestionar llegan por los
    // roles de organización "Consulta de catálogo" y "Clientes", que no son de sistema.
    expect(roles).toEqual([
      { name: 'Admin', scope: 'ORGANIZATION', system_key: 'ADMIN', permissions: 53 },
      { name: 'Almacenista', scope: 'BRANCH', system_key: null, permissions: 4 },
      { name: 'Clientes', scope: 'ORGANIZATION', system_key: null, permissions: 1 },
      { name: 'Consulta de catálogo', scope: 'ORGANIZATION', system_key: null, permissions: 1 },
      { name: 'Vendedor', scope: 'BRANCH', system_key: null, permissions: 3 },
    ]);
  });

  it('0012 crea los roles provisionales por organización y deja solo los permisos aprobados', async () => {
    await migrateFirst(db, 12);
    const { orgA, orgB, sellerId, otherId, userId } = await withClient(
      db,
      'app_owner',
      async (c) => {
        const one = async (text: string, values: unknown[]) =>
          (await c.query<{ id: string }>(text, values)).rows[0]!.id;
        const roleSql =
          "insert into role (organization_id, name, scope) values ($1, $2, 'BRANCH') returning id";
        const orgA = await insertOrganization(c, 'Con Vendedor');
        const orgB = await insertOrganization(c, 'Sin roles');
        const sellerId = await one(roleSql, [orgA, 'vendedor']);
        const otherId = await one(roleSql, [orgA, 'Cajero']);
        for (const key of [
          'producto.ver',
          'stock.ver',
          'stock.ver_otras_sucursales',
          'transferencia.solicitar',
          'venta.crear',
          'cliente.gestionar',
          'producto.ver_costo',
          'margen.ver',
          'compra.registrar_costo',
        ]) {
          await c.query('insert into role_permission (role_id, permission_key) values ($1, $2)', [
            sellerId,
            key,
          ]);
        }
        await c.query(
          "insert into role_permission (role_id, permission_key) values ($1, 'transferencia.solicitar')",
          [otherId],
        );
        const branchId = await one(
          "insert into branch (organization_id, code, name) values ($1, 'R1', 'Sucursal') returning id",
          [orgA],
        );
        const userId = await one(
          "insert into app_user (organization_id, username, full_name, password_hash) values ($1, 'v', 'X', 'h') returning id",
          [orgA],
        );
        await c.query(assignSql, [userId, sellerId, branchId]);
        return { orgA, orgB, sellerId, otherId, userId };
      },
    );

    await runMigrations(db.url('app_owner'));
    await withClient(db, 'app_rw', async (c) => {
      const permissionsOf = async (organizationId: string, name: string) =>
        (
          await c.query<{ permission_key: string }>(
            `select p.permission_key from role_permission p join role r on r.id = p.role_id
             where r.organization_id = $1 and lower(r.name) = $2 order by 1`,
            [organizationId, name],
          )
        ).rows.map((row) => row.permission_key);
      // Estado final de la cadena (runMigrations llega hasta la última). 0012 deja lo aprobado en
      // B6-21; desde 0017, producto.ver y cliente.gestionar (de organización) ya no están en los
      // roles de sucursal sino en "Consulta de catálogo" y "Clientes".
      const seller = ['stock.ver', 'stock.ver_otras_sucursales', 'venta.crear'];
      const warehouse = [
        'compra.recepcionar',
        'stock.reubicar',
        'stock.ver',
        'stock.ver_otras_sucursales',
      ];

      for (const org of [orgA, orgB]) {
        expect(await permissionsOf(org, 'vendedor')).toEqual(seller);
        expect(await permissionsOf(org, 'almacenista')).toEqual(warehouse);
        expect(await permissionsOf(org, 'consulta de catálogo')).toEqual(['producto.ver']);
        expect(await permissionsOf(org, 'clientes')).toEqual(['cliente.gestionar']);
      }

      const { rows: roles } = await c.query<{
        id: string;
        name: string;
        scope: string;
        provisional: boolean;
      }>('select id, name, scope, provisional from role where organization_id = $1', [orgA]);
      const byName = Object.fromEntries(
        roles.map((r) => [r.name.toLowerCase(), [r.scope, r.provisional]]),
      );
      expect(byName).toEqual({
        almacenista: ['BRANCH', true],
        cajero: ['BRANCH', false],
        clientes: ['ORGANIZATION', true],
        'consulta de catálogo': ['ORGANIZATION', true],
        vendedor: ['BRANCH', true],
      });
      expect(roles.map((r) => r.id)).toEqual(expect.arrayContaining([sellerId, otherId]));

      // Un rol que no es de los dos conserva lo suyo.
      const { rows: other } = await c.query(
        'select permission_key from role_permission where role_id = $1',
        [otherId],
      );
      expect(other).toEqual([{ permission_key: 'transferencia.solicitar' }]);

      // ADR-006 §4: quien perdió permisos ve el cambio desde el siguiente request. Sube en 0012 y
      // otra vez en 0017, que le asigna sus roles de organización.
      const { rows: users } = await c.query<{ perm_version: number }>(
        'select perm_version from app_user where id = $1',
        [userId],
      );
      expect(users[0]!.perm_version).toBe(3);
    });
  });

  // Va al final: borra todo lo anterior.
  it('db:reset deja la base vacía y con los permisos de app_rw restaurados', async () => {
    await resetDatabase(db.url('app_owner'));
    await withClient(db, 'app_rw', async (c) => {
      const { rows } = await c.query<{ n: string }>('select count(*) as n from organization');
      expect(rows[0]!.n).toBe('0');
      const orgId = await insertOrganization(c);
      await insertAuditEvent(c, orgId);
      await expect(c.query('delete from audit_event')).rejects.toThrow(/permission denied/);
    });
  });
});
