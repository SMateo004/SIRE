import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './index.js';
import { resetDatabase, runMigrations } from './migrate.js';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

const EXPECTED_TABLES = [
  'app_user',
  'audit_event',
  'auth_session',
  'branch',
  'idempotency_key',
  'login_attempt',
  'notification',
  'organization',
  'organization_setting',
  'permission',
  'refresh_token',
  'role',
  'role_permission',
  'user_branch_role',
  'user_mfa',
  'user_mfa_recovery_code',
  'user_pin',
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

describe('esquema base (migraciones 0000–0002)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
    await runMigrations(db.url('app_owner'));
  });

  afterAll(async () => {
    await db?.container.stop();
  });

  it('crea todas las tablas de la Fase 0A', async () => {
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
