import {
  appUser,
  branch,
  type Database,
  organization,
  organizationSetting,
  role,
  rolePermission,
  userRoleAssignment,
} from '@sisrep/db';
import {
  ADMIN_ROLE_KEY,
  BASE_CURRENCY,
  DEFAULT_LOCALE,
  DEFAULT_TIME_ZONE,
  PERMISSION_KEYS,
  PROVISIONAL_COMPANION_ROLES,
  PROVISIONAL_ROLES,
} from '@sisrep/shared';
import { eq, inArray, ne } from 'drizzle-orm';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';

// SEED-01: datos base para desarrollo. Nunca en producción: crea usuarios con una contraseña
// conocida. En producción la instalación empieza con `create-admin`.
// IDs fijos para que correrlo dos veces no duplique nada (ON CONFLICT DO NOTHING).

export const DEV_SEED = {
  organization: {
    id: '019a2b00-0000-7000-8000-000000000001',
    name: 'Repuestos Demo',
    slug: 'demo',
  },
  // D-03: almacén central y sucursales; CLAUDE.md §8: 3 sucursales.
  branches: [
    {
      id: '019a2b00-0000-7000-8000-000000000101',
      code: 'CEN',
      name: 'Almacén central',
      isCentral: true,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000102',
      code: 'SC1',
      name: 'Sucursal 1',
      isCentral: false,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000103',
      code: 'SC2',
      name: 'Sucursal 2',
      isCentral: false,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000104',
      code: 'SC3',
      name: 'Sucursal 3',
      isCentral: false,
    },
  ],
  // ADR-006 §5. Vendedor y Almacenista son provisionales hasta E-28.
  roles: [
    {
      id: '019a2b00-0000-7000-8000-000000000201',
      name: 'Admin',
      description: 'Administrador: rol del sistema.',
      scope: 'ORGANIZATION',
      systemKey: ADMIN_ROLE_KEY,
      provisional: false,
      permissions: PERMISSION_KEYS,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000202',
      ...PROVISIONAL_ROLES[0],
      systemKey: null,
      provisional: true,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000203',
      ...PROVISIONAL_ROLES[1],
      systemKey: null,
      provisional: true,
    },
    // Roles de organización que acompañan a Vendedor y Almacenista (2026-11-19).
    {
      id: '019a2b00-0000-7000-8000-000000000204',
      ...PROVISIONAL_ROLES[2],
      systemKey: null,
      provisional: true,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000205',
      ...PROVISIONAL_ROLES[3],
      systemKey: null,
      provisional: true,
    },
  ],
  users: [
    {
      id: '019a2b00-0000-7000-8000-000000000301',
      username: 'admin',
      fullName: 'Admin de desarrollo',
      roleId: '019a2b00-0000-7000-8000-000000000201',
      // Rol de organización: sin sucursal.
      branches: [],
    },
    {
      id: '019a2b00-0000-7000-8000-000000000302',
      username: 'vendedor1',
      fullName: 'Vendedor de desarrollo',
      roleId: '019a2b00-0000-7000-8000-000000000202',
      branches: ['SC1'],
    },
    {
      id: '019a2b00-0000-7000-8000-000000000303',
      username: 'almacen1',
      fullName: 'Almacenista de desarrollo',
      roleId: '019a2b00-0000-7000-8000-000000000203',
      branches: ['CEN'],
    },
  ],
  // Solo ajustes técnicos. Margen mínimo y cargas tributarias son decisiones del dueño.
  settings: [
    { key: 'time_zone', value: DEFAULT_TIME_ZONE },
    { key: 'base_currency', value: BASE_CURRENCY },
    { key: 'locale', value: DEFAULT_LOCALE },
  ],
} as const;

export class SeedRefusedError extends Error {
  override readonly name = 'SeedRefusedError';
}

export interface SeedDevResult {
  createdUsers: string[];
  // Solo cuando se generó (no vino SEED_DEV_PASSWORD) y se creó al menos un usuario.
  generatedPassword?: string;
}

export const DEV_SEED_FLAG = '--yes-dev-seed';
export const DEV_SEED_ENV = 'ALLOW_DEV_SEED';

export interface SeedDevOptions {
  nodeEnv: string | undefined;
  // Confirmación explícita (DEV_SEED_FLAG o DEV_SEED_ENV=true): además de NODE_ENV.
  allow: boolean;
  password?: string | undefined;
}

// Guardia: las dos condiciones a la vez. Un NODE_ENV vacío no alcanza, y el flag evita
// sembrar por error una base que se dejó con NODE_ENV=development.
export function assertDevSeedAllowed(options: Pick<SeedDevOptions, 'nodeEnv' | 'allow'>): void {
  if (options.nodeEnv !== 'development' && options.nodeEnv !== 'test') {
    throw new SeedRefusedError(
      `El seed de desarrollo solo corre con NODE_ENV=development o test (actual: ${options.nodeEnv || 'vacío'}).`,
    );
  }
  if (!options.allow) {
    throw new SeedRefusedError(
      `Este comando crea usuarios con contraseña conocida. Repítelo con ${DEV_SEED_FLAG} (o ${DEV_SEED_ENV}=true) si es una base de desarrollo.`,
    );
  }
}

/**
 * Lo que siembra seedOrganization: la organización, sus sucursales, roles, usuarios y ajustes.
 * DEV_SEED es el de desarrollo; el de demostración (seed-demo.ts) trae otro con una sola sucursal.
 */
export interface SeedDefinition {
  organization: { id: string; name: string; slug: string };
  branches: readonly { id: string; code: string; name: string; isCentral: boolean }[];
  roles: readonly ((typeof DEV_SEED.roles)[number] extends infer R
    ? Omit<R, 'id'> & { id: string }
    : never)[];
  /** `branches`: códigos de sucursal; vacío para un rol de organización. */
  users: readonly {
    id: string;
    username: string;
    fullName: string;
    roleId: string;
    branches: readonly string[];
  }[];
  settings: typeof DEV_SEED.settings;
  /** Con PENDING_PASSWORD_CHANGE, la contraseña es temporal: se cambia al entrar. */
  userStatus: 'ACTIVE' | 'PENDING_PASSWORD_CHANGE';
}

export async function seedDev(
  db: Database,
  options: SeedDevOptions,
  hasher = new PasswordHasher(),
): Promise<SeedDevResult> {
  return seedOrganization(db, { ...DEV_SEED, userStatus: 'ACTIVE' }, options, hasher);
}

export async function seedOrganization(
  db: Database,
  seed: SeedDefinition,
  options: SeedDevOptions,
  hasher = new PasswordHasher(),
): Promise<SeedDevResult> {
  assertDevSeedAllowed(options);
  const orgId = seed.organization.id;

  return db.transaction(async (tx) => {
    const foreign = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(ne(organization.id, orgId))
      .limit(1);
    if (foreign.length > 0) {
      throw new SeedRefusedError(
        `La base tiene una organización que no es la del seed «${seed.organization.name}»; no se toca.`,
      );
    }

    await tx.insert(organization).values(seed.organization).onConflictDoNothing();
    await tx
      .insert(branch)
      .values(seed.branches.map((b) => ({ ...b, organizationId: orgId })))
      .onConflictDoNothing();
    await tx
      .insert(role)
      .values(
        seed.roles.map((r) => ({
          id: r.id,
          organizationId: orgId,
          name: r.name,
          description: r.description,
          scope: r.scope,
          systemKey: r.systemKey,
          provisional: r.provisional,
        })),
      )
      .onConflictDoNothing();
    // Por nombre: una base que ya corrió la migración 0017 tiene los roles de organización
    // provisionales con otro id, y el insert de arriba no los pisa.
    const savedRoles = await tx
      .select({ id: role.id, name: role.name })
      .from(role)
      .where(eq(role.organizationId, orgId));
    const idByName = new Map(savedRoles.map((r) => [r.name.toLowerCase(), r.id] as const));
    const roleIdOf = (r: { id: string; name: string }) =>
      idByName.get(r.name.toLowerCase()) ?? r.id;
    // Solo agrega: un permiso que el admin quitó a mano en desarrollo vuelve en la siguiente corrida.
    await tx
      .insert(rolePermission)
      .values(
        seed.roles.flatMap((r) =>
          r.permissions.map((permissionKey) => ({ roleId: roleIdOf(r), permissionKey })),
        ),
      )
      .onConflictDoNothing();
    await tx
      .insert(organizationSetting)
      .values(seed.settings.map((s) => ({ ...s, organizationId: orgId })))
      .onConflictDoNothing();

    // Las contraseñas de usuarios que ya existen no se tocan.
    const existing = new Set(
      (
        await tx
          .select({ id: appUser.id })
          .from(appUser)
          .where(
            inArray(
              appUser.id,
              seed.users.map((u) => u.id),
            ),
          )
      ).map((r) => r.id),
    );
    const toCreate = seed.users.filter((u) => !existing.has(u.id));
    let generatedPassword: string | undefined;
    if (toCreate.length > 0) {
      const password = options.password || (generatedPassword = generateTemporaryPassword());
      const passwordHash = await hasher.hash(password);
      await tx.insert(appUser).values(
        toCreate.map((u) => ({
          id: u.id,
          organizationId: orgId,
          username: u.username,
          fullName: u.fullName,
          passwordHash,
          status: seed.userStatus,
        })),
      );
    }

    // Rol ORGANIZATION → una asignación sin sucursal; rol BRANCH → una por sucursal (ADR-006 §1).
    // Vendedor y Almacenista llevan además sus roles de organización (PROVISIONAL_COMPANION_ROLES).
    const branchIdByCode = new Map(seed.branches.map((b) => [b.code, b.id] as const));
    const roleById = new Map<string, (typeof seed.roles)[number]>(
      seed.roles.map((r) => [r.id, r] as const),
    );
    const companions = (roleId: string) =>
      (PROVISIONAL_COMPANION_ROLES[roleById.get(roleId)?.name ?? ''] ?? []).map((name) => {
        const companion = seed.roles.find((r) => r.name === name)!;
        return roleIdOf(companion);
      });
    await tx
      .insert(userRoleAssignment)
      .values(
        seed.users.flatMap((u): { userId: string; roleId: string; branchId: string | null }[] =>
          u.branches.length === 0
            ? [{ userId: u.id, roleId: roleIdOf(roleById.get(u.roleId)!), branchId: null }]
            : [
                ...u.branches.map((code) => ({
                  userId: u.id,
                  roleId: roleIdOf(roleById.get(u.roleId)!),
                  branchId: branchIdByCode.get(code)!,
                })),
                ...companions(u.roleId).map((roleId) => ({
                  userId: u.id,
                  roleId,
                  branchId: null,
                })),
              ],
        ),
      )
      .onConflictDoNothing();

    return {
      createdUsers: toCreate.map((u) => u.username),
      ...(generatedPassword !== undefined && { generatedPassword }),
    };
  });
}
