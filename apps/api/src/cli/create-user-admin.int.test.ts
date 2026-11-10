import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../infra/crypto/index.js';
import { BootstrapAdminError, bootstrapAdmin } from './bootstrap-admin.js';
import { CreateUserError, createUser } from './create-user-core.js';
import { seedDev } from './seed-dev.js';

// B6-19: un segundo administrador exige --confirm, y se reconoce por system_key.
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;

describe('create-user: administradores adicionales', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  const hasher = new PasswordHasher();

  const count = async () =>
    Number((await conn.pool.query<{ n: string }>('select count(*) as n from app_user')).rows[0]!.n);
  const input = (username: string, role: string, confirm?: boolean) => ({
    username,
    fullName: 'Administrador de prueba',
    role,
    ...(confirm !== undefined && { confirm }),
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

  it('sin --confirm no escribe nada', async () => {
    const before = await count();
    await expect(createUser(conn.db, input('sinconfirm', 'ADMIN'), hasher)).rejects.toThrow(
      CreateUserError,
    );
    expect(await count()).toBe(before);
  });

  it('con --confirm crea el administrador y deja user.admin_created', async () => {
    const result = await createUser(conn.db, input('segundo', 'ADMIN', true), hasher);
    const { rows } = await conn.pool.query<{ action: string; category: string }>(
      'select action, category from audit_event where entity_id = $1 order by action',
      [result.userId],
    );
    expect(rows).toEqual([
      { action: 'role.assigned', category: 'domain' },
      { action: 'user.admin_created', category: 'security' },
      { action: 'user.created', category: 'domain' },
    ]);
  });

  it('create-admin remite a create-user cuando ya hay un administrador', async () => {
    const attempt = bootstrapAdmin(conn.db, { username: 'otroadmin', fullName: 'Otro' }, hasher);
    await expect(attempt).rejects.toThrow(BootstrapAdminError);
    await expect(attempt).rejects.toThrow(/create-user --role ADMIN --confirm/);
  });

  // El último: renombra el rol.
  it('sin --confirm tampoco crea un administrador con el rol renombrado', async () => {
    await conn.pool.query("update role set name = 'Jefatura' where system_key = 'ADMIN'");
    const before = await count();
    await expect(createUser(conn.db, input('renom1', 'ADMIN'), hasher)).rejects.toThrow(
      /--confirm/,
    );
    await expect(createUser(conn.db, input('renom2', 'Jefatura'), hasher)).rejects.toThrow(
      /--confirm/,
    );
    expect(await count()).toBe(before);
  });

  it('un rol sin clave que se llama ADMIN no sustituye al del sistema', async () => {
    await conn.pool.query(
      `insert into role (organization_id, name, scope)
       select organization_id, 'admin', 'ORGANIZATION' from role where system_key = 'ADMIN'`,
    );
    await expect(createUser(conn.db, input('impostor', 'ADMIN'), hasher)).rejects.toThrow(
      /--confirm/,
    );
  });
});
