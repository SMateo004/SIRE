import {
  appUser,
  auditEvent,
  branch,
  type Database,
  organization,
  role,
  userBranchRole,
} from '@sisrep/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';

// USR-02: crea el primer administrador de una instalación nueva. Es el único camino para dar
// de alta un admin sin otro admin; por eso se niega a correr si ya existe uno activo.

export const bootstrapAdminInput = z.strictObject({
  organizationName: z.string().trim().min(1).max(120).optional(),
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
        .values({ name: input.organizationName })
        .returning({ id: organization.id });
      organizationId = created!.id;
    }

    // El rol del sistema (is_system) es el de administrador (seed de roles, 0A.5).
    const existingAdmin = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .innerJoin(userBranchRole, eq(userBranchRole.userId, appUser.id))
      .innerJoin(role, eq(role.id, userBranchRole.roleId))
      .where(
        and(
          eq(role.organizationId, organizationId),
          eq(role.isSystem, true),
          ne(appUser.status, 'DISABLED'),
        ),
      )
      .limit(1);
    if (existingAdmin.length > 0) {
      throw new BootstrapAdminError(
        'Ya existe un administrador activo. Los siguientes se crean desde la aplicación.',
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
        .where(and(eq(role.organizationId, organizationId), eq(role.isSystem, true)))
    )[0]?.id;
    if (!adminRoleId) {
      const [created] = await tx
        .insert(role)
        .values({
          organizationId,
          name: 'Admin',
          description: 'Administrador: rol del sistema.',
          isSystem: true,
        })
        .returning({ id: role.id });
      adminRoleId = created!.id;
    }

    const [user] = await tx
      .insert(appUser)
      .values({
        organizationId,
        username: input.username,
        fullName: input.fullName,
        passwordHash,
        status: 'PENDING_PASSWORD_CHANGE',
      })
      .returning({ id: appUser.id });
    const userId = user!.id;

    // Los permisos por sucursal se fijan en ADR-006 (0B.2); por ahora el admin queda en todas.
    const branches = await tx
      .select({ id: branch.id, code: branch.code })
      .from(branch)
      .where(eq(branch.organizationId, organizationId));
    await tx
      .insert(userBranchRole)
      .values(branches.map((b) => ({ userId, branchId: b.id, roleId: adminRoleId })));

    const branchCodes = branches.map((b) => b.code).sort();
    await tx.insert(auditEvent).values({
      organizationId,
      category: 'security',
      action: 'user.bootstrap_admin',
      entityType: 'app_user',
      entityId: userId,
      after: {
        username: input.username,
        fullName: input.fullName,
        status: 'PENDING_PASSWORD_CHANGE',
        role: 'Admin',
        branches: branchCodes,
      },
      reason: 'Primer administrador (create-admin)',
    });

    return { organizationId, userId, temporaryPassword, branchCodes };
  });
}
