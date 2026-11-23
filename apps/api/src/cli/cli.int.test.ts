import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_KEYS } from '@sisrep/shared';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../infra/crypto/index.js';
import { BootstrapAdminError, bootstrapAdmin } from './bootstrap-admin.js';
import { DEV_SEED, SeedRefusedError, seedDev } from './seed-dev.js';

// 0A.5 y 0B.1 contra PostgreSQL real, conectados como app_rw (como en producción).

// Contraseñas de prueba: se generan en cada corrida, ninguna queda escrita en el repo.
const randomValue = (prefix: string) => `${prefix}-${randomBytes(12).toString('base64url')}`;

describe('seed de desarrollo y create-admin', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  const hasher = new PasswordHasher();

  const count = async (sqlText: string): Promise<number> => {
    const { rows } = await conn.pool.query<{ n: string }>(sqlText);
    return Number(rows[0]!.n);
  };
  const permissionsOf = async (roleId: string): Promise<string[]> => {
    const { rows } = await conn.pool.query<{ permission_key: string }>(
      'select permission_key from role_permission where role_id = $1 order by 1',
      [roleId],
    );
    return rows.map((r) => r.permission_key);
  };
  const sorted = (keys: readonly string[]) => [...keys].sort();
  const snapshot = async () => ({
    organizations: await count('select count(*) as n from organization'),
    branches: await count('select count(*) as n from branch'),
    centrals: await count('select count(*) as n from branch where is_central'),
    roles: await count('select count(*) as n from role'),
    systemRoles: await count("select count(*) as n from role where system_key = 'ADMIN'"),
    users: await count('select count(*) as n from app_user'),
    assignments: await count('select count(*) as n from user_role_assignment'),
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

  // ADR-006 §5: la fuente de verdad es PERMISSIONS de @sisrep/shared; la migración 0003 la siembra.
  it('la base tiene exactamente el catálogo de permisos de @sisrep/shared', async () => {
    const { rows } = await conn.pool.query<{ key: string }>('select key from permission');
    expect(sorted(rows.map((r) => r.key))).toEqual(sorted(PERMISSION_KEYS));
    expect(PERMISSION_KEYS).toHaveLength(50);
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

    it('crea central + 3 sucursales, 5 roles con sus permisos, 3 usuarios y los ajustes técnicos', async () => {
      const result = await seedDev(conn.db, { nodeEnv: 'test', allow: true }, hasher);
      expect(result.createdUsers).toEqual(['admin', 'vendedor1', 'almacen1']);
      expect(result.generatedPassword).toHaveLength(20);
      expect(await snapshot()).toEqual({
        organizations: 1,
        branches: 4,
        centrals: 1,
        roles: 5,
        systemRoles: 1,
        users: 3,
        // admin: una sin sucursal (ORGANIZATION); vendedor1 y almacen1: una en su sucursal, más sus
        // roles de organización (vendedor1: catálogo y clientes; almacen1: catálogo).
        assignments: 6,
        settings: 3,
        // ADMIN tiene una fila por permiso del catálogo.
        rolePermissions:
          PERMISSION_KEYS.length +
          Object.values(DEFAULT_ROLE_PERMISSIONS).reduce((total, keys) => total + keys.length, 0),
      });
      const { rows } = await conn.pool.query<{ password_hash: string }>(
        "select password_hash from app_user where username = 'vendedor1'",
      );
      await expect(hasher.verify(rows[0]!.password_hash, result.generatedPassword!)).resolves.toBe(
        true,
      );
    });

    it('Admin es ORGANIZATION con todo el catálogo; Vendedor y Almacenista, BRANCH con los permisos por defecto', async () => {
      const [admin, seller, warehouse] = DEV_SEED.roles;
      expect(await permissionsOf(admin.id)).toEqual(sorted(PERMISSION_KEYS));
      expect(await permissionsOf(seller.id)).toEqual(sorted(DEFAULT_ROLE_PERMISSIONS.seller));
      expect(await permissionsOf(warehouse.id)).toEqual(sorted(DEFAULT_ROLE_PERMISSIONS.warehouse));

      const { rows } = await conn.pool.query(
        `select u.username, r.scope, b.code as branch
         from user_role_assignment a
         join app_user u on u.id = a.user_id
         join role r on r.id = a.role_id
         left join branch b on b.id = a.branch_id
         order by u.username, r.scope, r.name`,
      );
      expect(rows).toEqual([
        { username: 'admin', scope: 'ORGANIZATION', branch: null },
        { username: 'almacen1', scope: 'ORGANIZATION', branch: null },
        { username: 'almacen1', scope: 'BRANCH', branch: 'CEN' },
        { username: 'vendedor1', scope: 'ORGANIZATION', branch: null },
        { username: 'vendedor1', scope: 'ORGANIZATION', branch: null },
        { username: 'vendedor1', scope: 'BRANCH', branch: 'SC1' },
      ]);
    });

    it('un empleado por defecto no tiene producto.ver_costo, margen.ver ni venta.factura_fisica.editar', () => {
      const restricted = ['producto.ver_costo', 'margen.ver', 'venta.factura_fisica.editar'];
      for (const keys of Object.values(DEFAULT_ROLE_PERMISSIONS)) {
        expect(keys.filter((k) => restricted.includes(k))).toEqual([]);
      }
    });

    it('es idempotente: la segunda corrida no cambia nada ni toca contraseñas', async () => {
      const before = await snapshot();
      const hashBefore = await conn.pool.query('select username, password_hash from app_user');
      const result = await seedDev(
        conn.db,
        { nodeEnv: 'test', allow: true, password: randomValue('otra') },
        hasher,
      );
      expect(result).toEqual({ createdUsers: [] });
      expect(await snapshot()).toEqual(before);
      const hashAfter = await conn.pool.query('select username, password_hash from app_user');
      expect(hashAfter.rows).toEqual(hashBefore.rows);
    });

    it('usa SEED_DEV_PASSWORD cuando viene, y entonces no muestra ninguna', async () => {
      const seedPassword = randomValue('dev');
      await tdb.reset();
      const result = await seedDev(
        conn.db,
        { nodeEnv: 'test', allow: true, password: seedPassword },
        hasher,
      );
      expect(result.generatedPassword).toBeUndefined();
      const { rows } = await conn.pool.query<{ password_hash: string }>(
        "select password_hash from app_user where username = 'admin'",
      );
      await expect(hasher.verify(rows[0]!.password_hash, seedPassword)).resolves.toBe(true);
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

    it('en una organización nueva crea Vendedor y Almacenista provisionales con sus permisos (B6-22)', async () => {
      const result = await bootstrapAdmin(
        conn.db,
        { organizationName: 'Repuestos SC', username: 'dueno', fullName: 'Dueño' },
        hasher,
      );
      const { rows } = await conn.pool.query<{
        id: string;
        name: string;
        scope: string;
        provisional: boolean;
      }>('select id, name, scope, provisional from role where organization_id = $1 order by name', [
        result.organizationId,
      ]);
      expect(rows.map((r) => [r.name, r.scope, r.provisional])).toEqual([
        ['Admin', 'ORGANIZATION', false],
        ['Almacenista', 'BRANCH', true],
        ['Clientes', 'ORGANIZATION', true],
        ['Consulta de catálogo', 'ORGANIZATION', true],
        ['Vendedor', 'BRANCH', true],
      ]);
      expect(await permissionsOf(rows[1]!.id)).toEqual(sorted(DEFAULT_ROLE_PERMISSIONS.warehouse));
      expect(await permissionsOf(rows[2]!.id)).toEqual(sorted(DEFAULT_ROLE_PERMISSIONS.customers));
      expect(await permissionsOf(rows[3]!.id)).toEqual(
        sorted(DEFAULT_ROLE_PERMISSIONS.catalogViewer),
      );
      expect(await permissionsOf(rows[4]!.id)).toEqual(sorted(DEFAULT_ROLE_PERMISSIONS.seller));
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
      // ADR-024 §3: la temporal de create-admin vence a las 72 h, como la del reset.
      const [expiry] = (
        await conn.pool.query<{ hours: string }>(
          "select extract(epoch from password_expires_at - now()) / 3600 as hours from app_user where username = 'dueno'",
        )
      ).rows;
      expect(Number(expiry!.hours)).toBeGreaterThan(71.9);
      expect(Number(expiry!.hours)).toBeLessThanOrEqual(72);
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now() + 71.9 * 3_600_000);
      expect(rows[0]!.password_hash).toMatch(/^\$argon2id\$/);
      await expect(hasher.verify(rows[0]!.password_hash, result.temporaryPassword)).resolves.toBe(
        true,
      );
      expect(await count('select count(*) as n from branch where is_central')).toBe(1);
      expect(await count("select count(*) as n from role where system_key = 'ADMIN'")).toBe(1);

      // ADR-006: una sola asignación, sin sucursal, a un rol ORGANIZATION con todo el catálogo.
      const { rows: assignments } = await conn.pool.query<{
        role_id: string;
        branch_id: string | null;
        scope: string;
      }>(
        'select a.role_id, a.branch_id, r.scope from user_role_assignment a join role r on r.id = a.role_id',
      );
      expect(assignments).toHaveLength(1);
      expect(assignments[0]).toMatchObject({ branch_id: null, scope: 'ORGANIZATION' });
      expect(await permissionsOf(assignments[0]!.role_id)).toEqual(sorted(PERMISSION_KEYS));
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

      // Pasa por recordAuditEvent con el contexto de un comando de servidor (ADR-021).
      const { rows: ctx } = await conn.pool.query(
        "select actor_user_id, request_id, ip, after from audit_event where action = 'user.bootstrap_admin'",
      );
      expect(ctx[0]).toEqual({
        actor_user_id: null,
        request_id: 'cli:create-admin',
        ip: null,
        after: {
          username: 'dueno',
          fullName: 'Dueño',
          status: 'PENDING_PASSWORD_CHANGE',
          roles: [{ name: 'Admin', scope: 'ORGANIZATION' }],
        },
      });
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
