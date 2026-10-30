import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../infra/crypto/index.js';
import { BootstrapAdminError, bootstrapAdmin } from './bootstrap-admin.js';
import { SeedRefusedError, seedDev } from './seed-dev.js';

// 0A.5 contra PostgreSQL real, conectados como app_rw (como en producción).
describe('seed de desarrollo y create-admin', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  const hasher = new PasswordHasher();

  const count = async (sqlText: string): Promise<number> => {
    const { rows } = await conn.pool.query<{ n: string }>(sqlText);
    return Number(rows[0]!.n);
  };
  const snapshot = async () => ({
    organizations: await count('select count(*) as n from organization'),
    branches: await count('select count(*) as n from branch'),
    centrals: await count('select count(*) as n from branch where is_central'),
    roles: await count('select count(*) as n from role'),
    systemRoles: await count('select count(*) as n from role where is_system'),
    users: await count('select count(*) as n from app_user'),
    assignments: await count('select count(*) as n from user_branch_role'),
    settings: await count('select count(*) as n from organization_setting'),
    rolePermissions: await count('select count(*) as n from role_permission'),
  });

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
  });

  afterAll(async () => {
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  describe('seedDev', () => {
    beforeAll(async () => {
      await tdb.reset();
    });

    it('se niega a correr con NODE_ENV=production y no escribe nada', async () => {
      await expect(seedDev(conn.db, { nodeEnv: 'production', allow: true })).rejects.toThrow(
        SeedRefusedError,
      );
      expect(await count('select count(*) as n from organization')).toBe(0);
    });

    it('sin la confirmación explícita tampoco escribe nada, aunque NODE_ENV sea development', async () => {
      await expect(seedDev(conn.db, { nodeEnv: 'development', allow: false })).rejects.toThrow(
        /--yes-dev-seed/,
      );
      expect(await count('select count(*) as n from organization')).toBe(0);
    });

    it('crea central + 3 sucursales, 3 roles sin permisos, 3 usuarios y los ajustes técnicos', async () => {
      const result = await seedDev(conn.db, { nodeEnv: 'test', allow: true }, hasher);
      expect(result.createdUsers).toEqual(['admin', 'vendedor1', 'almacen1']);
      expect(result.generatedPassword).toHaveLength(20);
      expect(await snapshot()).toEqual({
        organizations: 1,
        branches: 4,
        centrals: 1,
        roles: 3,
        systemRoles: 1,
        users: 3,
        assignments: 6,
        settings: 3,
        rolePermissions: 0,
      });
      const { rows } = await conn.pool.query<{ password_hash: string }>(
        "select password_hash from app_user where username = 'vendedor1'",
      );
      await expect(hasher.verify(rows[0]!.password_hash, result.generatedPassword!)).resolves.toBe(
        true,
      );
    });

    it('es idempotente: la segunda corrida no cambia nada ni toca contraseñas', async () => {
      const before = await snapshot();
      const hashBefore = await conn.pool.query('select username, password_hash from app_user');
      const result = await seedDev(
        conn.db,
        { nodeEnv: 'test', allow: true, password: 'otra-cosa' },
        hasher,
      );
      expect(result).toEqual({ createdUsers: [] });
      expect(await snapshot()).toEqual(before);
      const hashAfter = await conn.pool.query('select username, password_hash from app_user');
      expect(hashAfter.rows).toEqual(hashBefore.rows);
    });

    it('usa SEED_DEV_PASSWORD cuando viene, y entonces no muestra ninguna', async () => {
      await tdb.reset();
      const result = await seedDev(
        conn.db,
        { nodeEnv: 'test', allow: true, password: 'clave-dev-123' },
        hasher,
      );
      expect(result.generatedPassword).toBeUndefined();
      const { rows } = await conn.pool.query<{ password_hash: string }>(
        "select password_hash from app_user where username = 'admin'",
      );
      await expect(hasher.verify(rows[0]!.password_hash, 'clave-dev-123')).resolves.toBe(true);
    });

    it('create-admin se niega sobre una base que ya tiene admin activo', async () => {
      await expect(
        bootstrapAdmin(conn.db, { username: 'otro', fullName: 'Otro' }, hasher),
      ).rejects.toThrow(/Ya existe un administrador activo/);
    });
  });

  describe('bootstrapAdmin (create-admin)', () => {
    beforeEach(async () => {
      await tdb.reset();
    });

    it('sin organización exige --org', async () => {
      await expect(
        bootstrapAdmin(conn.db, { username: 'dueno', fullName: 'Dueño' }, hasher),
      ).rejects.toThrow(BootstrapAdminError);
      expect(await count('select count(*) as n from app_user')).toBe(0);
    });

    it('crea organización, central, rol Admin y un admin pendiente de cambiar la contraseña', async () => {
      const result = await bootstrapAdmin(
        conn.db,
        { organizationName: 'Repuestos SC', username: 'dueno', fullName: 'Dueño' },
        hasher,
      );
      expect(result.branchCodes).toEqual(['CEN']);
      expect(result.temporaryPassword).toHaveLength(20);

      const { rows } = await conn.pool.query<{ status: string; password_hash: string }>(
        "select status, password_hash from app_user where username = 'dueno'",
      );
      expect(rows[0]!.status).toBe('PENDING_PASSWORD_CHANGE');
      expect(rows[0]!.password_hash).toMatch(/^\$argon2id\$/);
      await expect(hasher.verify(rows[0]!.password_hash, result.temporaryPassword)).resolves.toBe(
        true,
      );
      expect(await count('select count(*) as n from branch where is_central')).toBe(1);
      expect(await count('select count(*) as n from role where is_system')).toBe(1);
      expect(await count('select count(*) as n from user_branch_role')).toBe(1);
    });

    it('deja un evento de auditoría de seguridad sin la contraseña ni el hash', async () => {
      const result = await bootstrapAdmin(
        conn.db,
        { organizationName: 'Repuestos SC', username: 'dueno', fullName: 'Dueño' },
        hasher,
      );
      const { rows } = await conn.pool.query<{ category: string; event: string }>(
        "select category, row_to_json(audit_event)::text as event from audit_event where action = 'user.bootstrap_admin'",
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.category).toBe('security');
      expect(rows[0]!.event).not.toContain(result.temporaryPassword);
      expect(rows[0]!.event).not.toContain('argon2');
    });

    it('la segunda corrida se niega; con el admin desactivado vuelve a permitirse', async () => {
      await bootstrapAdmin(
        conn.db,
        { organizationName: 'Repuestos SC', username: 'dueno', fullName: 'Dueño' },
        hasher,
      );
      await expect(
        bootstrapAdmin(conn.db, { username: 'otro', fullName: 'Otro' }, hasher),
      ).rejects.toThrow(/Ya existe un administrador activo/);

      await conn.pool.query("update app_user set status = 'DISABLED' where username = 'dueno'");
      await expect(
        bootstrapAdmin(conn.db, { username: 'DUENO', fullName: 'Otro' }, hasher),
      ).rejects.toThrow(/ya existe/);
      await expect(
        bootstrapAdmin(conn.db, { username: 'dueno2', fullName: 'Dueño 2' }, hasher),
      ).resolves.toMatchObject({ branchCodes: ['CEN'] });
    });

    it('dos ejecuciones simultáneas crean un solo admin', async () => {
      await conn.pool.query("insert into organization (name) values ('Repuestos SC')");
      const results = await Promise.allSettled([
        bootstrapAdmin(conn.db, { username: 'uno', fullName: 'Uno' }, hasher),
        bootstrapAdmin(conn.db, { username: 'dos', fullName: 'Dos' }, hasher),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await count('select count(*) as n from app_user')).toBe(1);
    });

    it('el seed de desarrollo no toca una base con otra organización', async () => {
      await bootstrapAdmin(
        conn.db,
        { organizationName: 'Repuestos SC', username: 'dueno', fullName: 'Dueño' },
        hasher,
      );
      await expect(seedDev(conn.db, { nodeEnv: 'test', allow: true }, hasher)).rejects.toThrow(
        /no es la del seed/,
      );
    });

    it('rechaza un usuario con caracteres no permitidos', async () => {
      await expect(
        bootstrapAdmin(conn.db, { organizationName: 'X', username: 'a b', fullName: 'X' }, hasher),
      ).rejects.toThrow(/caracteres/);
    });
  });
});
