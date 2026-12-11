import { appUser, branch, type Database, organization, role, userRoleAssignment } from '@sisrep/db';
import { ADMIN_ROLE_KEY } from '@sisrep/shared';
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { readAuthPolicy } from '../modules/auth/index.js';
import {
  createAdminUser,
  ensureCentralBranch,
  insertOrganization,
} from '../modules/platform/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';

// USR-02: crea el primer administrador de una tienda (la crea si no existe, con el mismo servicio que
// la API de plataforma). Es el camino para dar de alta un admin sin otro admin; por eso se niega a
// correr si la tienda ya tiene uno activo.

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

    // Con varias tiendas (ADR-039) hay que decir cuál: --slug de una existente, o --org con uno nuevo
    // para crearla.
    const orgs = await tx
      .select({ id: organization.id, slug: organization.slug })
      .from(organization);
    let organizationId = input.organizationSlug
      ? orgs.find((o) => o.slug === input.organizationSlug)?.id
      : undefined;
    if (!organizationId) {
      const creating = orgs.length === 0 || input.organizationSlug !== undefined;
      if (!creating) {
        if (orgs.length > 1) {
          throw new BootstrapAdminError('Hay más de una organización: indica --slug <código>.');
        }
        organizationId = orgs[0]!.id;
      }
    }
    if (!organizationId) {
      if (!input.organizationName) {
        throw new BootstrapAdminError(
          orgs.length === 0
            ? 'La base no tiene organización: indica --org "<nombre>".'
            : 'No hay una organización con ese --slug: indica --org "<nombre>" para crearla.',
        );
      }
      const created = await insertOrganization(tx, {
        name: input.organizationName,
        slug: input.organizationSlug,
        centralBranchName: input.centralBranchName,
      });
      organizationId = created.id;
      await recordAuditEvent(
        tx,
        {
          action: 'organization.created',
          entityType: 'organization',
          entityId: organizationId,
          after: { name: created.name, slug: created.slug, status: 'ACTIVE' },
        },
        systemAuditContext(organizationId, 'create-admin'),
      );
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
          eq(appUser.isSupport, false),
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
    await ensureCentralBranch(tx, organizationId, input.centralBranchName);

    const temporaryHours = (await readAuthPolicy(tx, organizationId)).temporaryPasswordHours;
    const user = await createAdminUser(tx, organizationId, {
      username: input.username,
      fullName: input.fullName,
      passwordHash,
      // ADR-024 §3: la temporal vence como cualquier otra.
      temporaryPasswordHours: temporaryHours,
    });
    const userId = user.id;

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
      expiresAt: user.expiresAt,
      branchCodes,
    };
  });
}
