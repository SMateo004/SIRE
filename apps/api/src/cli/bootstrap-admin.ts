import {
  appUser,
  branch,
  type Database,
  organization,
  permission,
  role,
  rolePermission,
  userRoleAssignment,
} from '@sisrep/db';
import { ADMIN_ROLE_KEY, PROVISIONAL_ROLES } from '@sisrep/shared';
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { readAuthPolicy } from '../modules/auth/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';

// USR-02: crea el primer administrador de una instalación nueva. Es el único camino para dar
// de alta un admin sin otro admin; por eso se niega a correr si ya existe uno activo.

export const bootstrapAdminInput = z.strictObject({
  organizationName: z.string().trim().min(1).max(120).optional(),
  // Identifica la organización en el login cuando hay más de una (ADR-005). Solo al crearla.
  organizationSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/, 'minúsculas, números y guiones (2 a 40)')
    .optional(),
  username: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9._-]{3,32}$/,
      'de 3 a 32 caracteres: letras, números, punto, guion o guion bajo',
    ),
  fullName: z.string().trim().min(1).max(120),
  centralBranchName: z.string().trim().min(1).max(120).default('Almacén central'),
});
export type BootstrapAdminInput = z.input<typeof bootstrapAdminInput>;

export interface BootstrapAdminResult {
  organizationId: string;
  userId: string;
  temporaryPassword: string;
  expiresAt: Date;
  branchCodes: string[];
}

export class BootstrapAdminError extends Error {
  override readonly name = 'BootstrapAdminError';
}

export async function bootstrapAdmin(
  db: Database,
  rawInput: BootstrapAdminInput,
  hasher = new PasswordHasher(),
): Promise<BootstrapAdminResult> {
  const input = bootstrapAdminInput.parse(rawInput);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hasher.hash(temporaryPassword);

  return db.transaction(async (tx) => {
    // Dos ejecuciones simultáneas no pueden crear dos "primeros" admins.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('sisrep.bootstrap_admin'))`);

    const orgs = await tx.select({ id: organization.id }).from(organization);
    if (orgs.length > 1) {
      throw new BootstrapAdminError('Hay más de una organización; el MVP opera con una sola.');
    }
    let organizationId = orgs[0]?.id;
    if (!organizationId) {
      if (!input.organizationName) {
        throw new BootstrapAdminError('La base no tiene organización: indica --org "<nombre>".');
      }
      const [created] = await tx
        .insert(organization)
        .values({ name: input.organizationName, slug: input.organizationSlug ?? null })
        .returning({ id: organization.id });
      organizationId = created!.id;

      // Las organizaciones anteriores los recibieron con la migración 0009.
      for (const { permissions, ...provisionalRole } of PROVISIONAL_ROLES) {
        const [seeded] = await tx
          .insert(role)
          .values({ ...provisionalRole, organizationId, provisional: true })
          .returning({ id: role.id });
        await tx
          .insert(rolePermission)
          .values(permissions.map((permissionKey) => ({ roleId: seeded!.id, permissionKey })));
      }
    }

    // El administrador es el rol con system_key ADMIN (ADR-006 §2).
    const existingAdmin = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .innerJoin(userRoleAssignment, eq(userRoleAssignment.userId, appUser.id))
      .innerJoin(role, eq(role.id, userRoleAssignment.roleId))
      .where(
        and(
          eq(role.organizationId, organizationId),
          eq(role.systemKey, ADMIN_ROLE_KEY),
          ne(appUser.status, 'DISABLED'),
        ),
      )
      .limit(1);
    if (existingAdmin.length > 0) {
      throw new BootstrapAdminError(
        'Ya existe un administrador activo. Los siguientes se crean con create-user --role ADMIN --confirm.',
      );
    }

    const sameUsername = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(
        and(
          eq(appUser.organizationId, organizationId),
          sql`lower(${appUser.username}) = lower(${input.username})`,
        ),
      );
    if (sameUsername.length > 0) {
      throw new BootstrapAdminError(`El usuario "${input.username}" ya existe.`);
    }

    // D-03: hay almacén central. Si todavía no existe, se crea para poder asignar el rol.
    const central = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(and(eq(branch.organizationId, organizationId), eq(branch.isCentral, true)));
    if (central.length === 0) {
      await tx.insert(branch).values({
        organizationId,
        code: 'CEN',
        name: input.centralBranchName,
        isCentral: true,
      });
    }

    let adminRoleId = (
      await tx
        .select({ id: role.id })
        .from(role)
        .where(and(eq(role.organizationId, organizationId), eq(role.systemKey, ADMIN_ROLE_KEY)))
    )[0]?.id;
    if (!adminRoleId) {
      const [created] = await tx
        .insert(role)
        .values({
          organizationId,
          name: 'Admin',
          description: 'Administrador: rol del sistema.',
          scope: 'ORGANIZATION',
          systemKey: ADMIN_ROLE_KEY,
        })
        .returning({ id: role.id });
      adminRoleId = created!.id;
    }
    // ADR-006 §3: ADMIN tiene filas explícitas con todo el catálogo (lo siembra la migración 0003).
    await tx
      .insert(rolePermission)
      .select(
        tx
          .select({
            roleId: sql<string>`${adminRoleId}::uuid`.as('role_id'),
            permissionKey: permission.key,
          })
          .from(permission),
      )
      .onConflictDoNothing();

    const temporaryHours = (await readAuthPolicy(tx, organizationId)).temporaryPasswordHours;
    const [user] = await tx
      .insert(appUser)
      .values({
        organizationId,
        username: input.username,
        fullName: input.fullName,
        passwordHash,
        status: 'PENDING_PASSWORD_CHANGE',
        // ADR-024 §3: la temporal vence como cualquier otra.
        passwordExpiresAt: sql`now() + make_interval(hours => ${temporaryHours})`,
      })
      .returning({ id: appUser.id, passwordExpiresAt: appUser.passwordExpiresAt });
    const userId = user!.id;

    // ADMIN es de organización: una sola asignación sin sucursal, que vale también para las futuras.
    await tx.insert(userRoleAssignment).values({ userId, roleId: adminRoleId, branchId: null });

    const branchCodes = (
      await tx
        .select({ code: branch.code })
        .from(branch)
        .where(eq(branch.organizationId, organizationId))
    )
      .map((b) => b.code)
      .sort();
    await recordAuditEvent(
      tx,
      {
        action: 'user.bootstrap_admin',
        entityType: 'app_user',
        entityId: userId,
        after: {
          username: input.username,
          fullName: input.fullName,
          status: 'PENDING_PASSWORD_CHANGE',
          roles: [{ name: 'Admin', scope: 'ORGANIZATION' }],
        },
        reason: 'Primer administrador (create-admin)',
      },
      systemAuditContext(organizationId, 'create-admin'),
    );

    return {
      organizationId,
      userId,
      temporaryPassword,
      expiresAt: user!.passwordExpiresAt!,
      branchCodes,
    };
  });
}
