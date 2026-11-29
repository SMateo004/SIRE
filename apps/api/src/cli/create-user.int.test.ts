import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../infra/crypto/index.js';
import { createUser, printCreatedUser } from './create-user-core.js';
import { DEV_SEED, seedDev } from './seed-dev.js';

// B6-18: contra PostgreSQL real, conectados como app_rw (como en producción).
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;

describe('create-user', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  const hasher = new PasswordHasher();

  const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
    (await conn.pool.query(text, values)).rows as T[];
  const baseInput = (username: string) => ({
    username,
    fullName: 'Empleado de prueba',
    role: 'Vendedor',
    branch: DEV_SEED.branches[1].code,
  });

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    await seedDev(conn.db, { nodeEnv: 'test', allow: true, password: PASSWORD }, hasher);
  });

  afterAll(async () => {
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  it('crea el usuario pendiente de cambio, con temporal de 72 h y la asignación en su sucursal', async () => {
    const result = await createUser(conn.db, baseInput('nuevo1'), hasher);
    const [user] = await q<{
      status: string;
      password_hash: string;
      hours: string;
    }>(
      `select status, password_hash,
         round(extract(epoch from password_expires_at - now()) / 3600) as hours
       from app_user where id = $1`,
      [result.userId],
    );
    expect(user!.status).toBe('PENDING_PASSWORD_CHANGE');
    expect(Number(user!.hours)).toBe(72);
    await expect(hasher.verify(user!.password_hash, result.temporaryPassword)).resolves.toBe(true);
    // El Vendedor recibe además sus roles de organización, sin sucursal (2026-11-19).
    expect(
      await q(
        'select role_id, branch_id from user_role_assignment where user_id = $1 order by role_id',
        [result.userId],
      ),
    ).toEqual([
      { role_id: DEV_SEED.roles[1].id, branch_id: DEV_SEED.branches[1].id },
      { role_id: DEV_SEED.roles[3].id, branch_id: null },
      { role_id: DEV_SEED.roles[4].id, branch_id: null },
    ]);
  });

  it('audita user.created y role.assigned como acción de sistema, sin secretos', async () => {
    const result = await createUser(conn.db, baseInput('nuevo2'), hasher);
    const rows = await q<{
      action: string;
      actor_user_id: string | null;
      request_id: string;
      event: string;
    }>(
      `select action, actor_user_id, request_id, row_to_json(audit_event)::text as event
       from audit_event where entity_id = $1 order by action`,
      [result.userId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'role.assigned',
      'role.assigned',
      'role.assigned',
      'user.created',
    ]);
    for (const row of rows) {
      expect(row.actor_user_id).toBeNull();
      expect(row.request_id).toBe('cli:create-user');
      expect(row.event).not.toContain(result.temporaryPassword);
    }
  });

  it('la temporal se imprime una sola vez, por la salida indicada', async () => {
    const result = await createUser(conn.db, baseInput('nuevo3'), hasher);
    const chunks: string[] = [];
    printCreatedUser('nuevo3', result, (text) => chunks.push(text));
    expect(chunks.join('').split(result.temporaryPassword)).toHaveLength(2);
  });

  it('un usuario repetido se rechaza sin crear nada', async () => {
    await createUser(conn.db, baseInput('repetido'), hasher);
    await expect(createUser(conn.db, baseInput('REPETIDO'), hasher)).rejects.toThrow(/ya existe/);
    expect(await q("select id from app_user where lower(username) = 'repetido'")).toHaveLength(1);
  });
});
