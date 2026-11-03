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
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_TIME_ZONE,
  PERMISSION_KEYS,
} from '@sisrep/shared';
import { inArray, ne } from 'drizzle-orm';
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
      permissions: PERMISSION_KEYS,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000202',
      name: 'Vendedor',
      description: 'Provisional hasta confirmar E-28.',
      scope: 'BRANCH',
      systemKey: null,
      permissions: DEFAULT_ROLE_PERMISSIONS.seller,
    },
    {
      id: '019a2b00-0000-7000-8000-000000000203',
      name: 'Almacenista',
      description: 'Provisional hasta confirmar E-28.',
      scope: 'BRANCH',
      systemKey: null,
      permissions: DEFAULT_ROLE_PERMISSIONS.warehouse,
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

export async function seedDev(
  db: Database,
  options: SeedDevOptions,
  hasher = new PasswordHasher(),
): Promise<SeedDevResult> {
  assertDevSeedAllowed(options);
  const orgId = DEV_SEED.organization.id;

  return db.transaction(async (tx) => {
    const foreign = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(ne(organization.id, orgId))
      .limit(1);
    if (foreign.length > 0) {
      throw new SeedRefusedError(
        'La base tiene una organización que no es la del seed de desarrollo; no se toca.',
      );
    }

    await tx.insert(organization).values(DEV_SEED.organization).onConflictDoNothing();
    await tx
      .insert(branch)
      .values(DEV_SEED.branches.map((b) => ({ ...b, organizationId: orgId })))
      .onConflictDoNothing();
    await tx
      .insert(role)
      .values(
        DEV_SEED.roles.map((r) => ({
          id: r.id,
          organizationId: orgId,
          name: r.name,
          description: r.description,
          scope: r.scope,
          systemKey: r.systemKey,
        })),
      )
      .onConflictDoNothing();
    // Solo agrega: un permiso que el admin quitó a mano en desarrollo vuelve en la siguiente corrida.
    await tx
      .insert(rolePermission)
      .values(
        DEV_SEED.roles.flatMap((r) =>
          r.permissions.map((permissionKey) => ({ roleId: r.id, permissionKey })),
        ),
      )
      .onConflictDoNothing();
    await tx
      .insert(organizationSetting)
      .values(DEV_SEED.settings.map((s) => ({ ...s, organizationId: orgId })))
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
              DEV_SEED.users.map((u) => u.id),
            ),
          )
      ).map((r) => r.id),
    );
    const toCreate = DEV_SEED.users.filter((u) => !existing.has(u.id));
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
          status: 'ACTIVE' as const,
        })),
      );
    }

    // Rol ORGANIZATION → una asignación sin sucursal; rol BRANCH → una por sucursal (ADR-006 §1).
    const branchIdByCode = new Map(DEV_SEED.branches.map((b) => [b.code, b.id] as const));
    await tx
      .insert(userRoleAssignment)
      .values(
        DEV_SEED.users.flatMap(
          (u): { userId: string; roleId: string; branchId: string | null }[] =>
            u.branches.length === 0
              ? [{ userId: u.id, roleId: u.roleId, branchId: null }]
              : u.branches.map((code) => ({
                  userId: u.id,
                  roleId: u.roleId,
                  branchId: branchIdByCode.get(code)!,
                })),
        ),
      )
      .onConflictDoNothing();

    return {
      createdUsers: toCreate.map((u) => u.username),
      ...(generatedPassword !== undefined && { generatedPassword }),
    };
  });
}
