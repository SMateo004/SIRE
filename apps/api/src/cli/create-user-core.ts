import { appUser, branch, type Database, organization, role, userRoleAssignment } from '@sisrep/db';
import { ADMIN_ROLE_KEY, PROVISIONAL_COMPANION_ROLES } from '@sisrep/shared';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';
import { readAuthPolicy } from '../modules/auth/index.js';

// Comando provisional hasta la API de usuarios del HITO 3: da de alta un usuario con un rol que ya
// existe. La contraseña temporal se genera aquí y se muestra una sola vez.

export const createUserInput = z.strictObject({
  username: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9._-]{3,32}$/,
      'de 3 a 32 caracteres: letras, números, punto, guion o guion bajo',
    ),
  fullName: z.string().trim().min(1).max(120),
  role: z.string().trim().min(1).max(120),
  branch: z.string().trim().min(1).max(32).optional(),
  organization: z.string().trim().toLowerCase().optional(),
  // Obligatorio para dar el rol ADMIN.
  confirm: z.boolean().default(false),
});
export type CreateUserInput = z.input<typeof createUserInput>;

export interface CreateUserResult {
  userId: string;
  temporaryPassword: string;
  expiresAt: Date;
}

export class CreateUserError extends Error {
  override readonly name = 'CreateUserError';
}

export async function createUser(
  db: Database,
  rawInput: CreateUserInput,
  hasher = new PasswordHasher(),
): Promise<CreateUserResult> {
  const input = createUserInput.parse(rawInput);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hasher.hash(temporaryPassword);

  return db.transaction(async (tx) => {
    const orgs = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(input.organization ? eq(organization.slug, input.organization) : sql`true`)
      .limit(2);
    if (orgs.length === 0) throw new CreateUserError('No existe esa organización.');
    if (orgs.length > 1) {
      throw new CreateUserError('Hay más de una organización: indica --org <slug>.');
    }
    const organizationId = orgs[0]!.id;

    const activeAdmins = await tx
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
    if (activeAdmins.length === 0) {
      throw new CreateUserError(
        'Esta organización no tiene un administrador activo: el primero se crea con create-admin.',
      );
    }

    const [target] = await tx
      .select({
        id: role.id,
        name: role.name,
        scope: role.scope,
        systemKey: role.systemKey,
        provisional: role.provisional,
      })
      .from(role)
      .where(
        and(
          eq(role.organizationId, organizationId),
          sql`(lower(${role.name}) = lower(${input.role}) or ${role.systemKey} = ${input.role})`,
        ),
      )
      // Primero la clave del sistema: si otro rol se llama igual, se exige la confirmación.
      .orderBy(sql`${role.systemKey} = ${input.role} desc nulls last`)
      .limit(1);
    if (!target) throw new CreateUserError(`El rol "${input.role}" no existe.`);
    // Por system_key, no por nombre: renombrar el rol no esquiva la confirmación.
    const isAdmin = target.systemKey === ADMIN_ROLE_KEY;
    if (isAdmin && !input.confirm) {
      throw new CreateUserError(
        'Dar el rol de administrador exige --confirm. No se escribió nada.',
      );
    }

    let branchId: string | null = null;
    if (target.scope === 'BRANCH') {
      if (!input.branch) {
        throw new CreateUserError(`El rol "${target.name}" es de sucursal: indica --branch.`);
      }
      const [found] = await tx
        .select({ id: branch.id })
        .from(branch)
        .where(
          and(
            eq(branch.organizationId, organizationId),
            eq(branch.code, input.branch),
            eq(branch.active, true),
          ),
        );
      if (!found) throw new CreateUserError(`La sucursal "${input.branch}" no existe.`);
      branchId = found.id;
    } else if (input.branch) {
      throw new CreateUserError(`El rol "${target.name}" es de organización: quita --branch.`);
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
      throw new CreateUserError(`El usuario "${input.username}" ya existe.`);
    }

    const temporaryHours = (await readAuthPolicy(tx, organizationId)).temporaryPasswordHours;
    const [user] = await tx
      .insert(appUser)
      .values({
        organizationId,
        username: input.username,
        fullName: input.fullName,
        passwordHash,
        status: 'PENDING_PASSWORD_CHANGE',
        passwordExpiresAt: sql`now() + make_interval(hours => ${temporaryHours})`,
      })
      .returning({ id: appUser.id, passwordExpiresAt: appUser.passwordExpiresAt });
    const userId = user!.id;
    await tx.insert(userRoleAssignment).values({ userId, roleId: target.id, branchId });

    const context = systemAuditContext(organizationId, 'create-user');
    await recordAuditEvent(
      tx,
      {
        action: 'user.created',
        entityType: 'app_user',
        entityId: userId,
        after: {
          username: input.username,
          fullName: input.fullName,
          status: 'PENDING_PASSWORD_CHANGE',
          roles: [{ name: target.name, scope: target.scope }],
        },
        reason: 'Alta desde el servidor (create-user)',
      },
      context,
    );
    await recordAuditEvent(
      tx,
      {
        action: 'role.assigned',
        entityType: 'user_role_assignment',
        entityId: userId,
        after: { userId, roleId: target.id, branchId },
        reason: 'Alta desde el servidor (create-user)',
      },
      context,
    );
    // Vendedor y Almacenista llevan además sus roles de organización (producto.ver y, el Vendedor,
    // cliente.gestionar): un rol de sucursal no otorga permisos de organización (ADR-006 §4).
    const companionNames = target.provisional
      ? (PROVISIONAL_COMPANION_ROLES[target.name] ?? [])
      : [];
    if (companionNames.length > 0) {
      const companions = await tx
        .select({ id: role.id })
        .from(role)
        .where(
          and(
            eq(role.organizationId, organizationId),
            eq(role.scope, 'ORGANIZATION'),
            eq(role.provisional, true),
            inArray(
              sql`lower(${role.name})`,
              companionNames.map((name) => name.toLowerCase()),
            ),
          ),
        );
      for (const companion of companions) {
        await tx
          .insert(userRoleAssignment)
          .values({ userId, roleId: companion.id, branchId: null });
        await recordAuditEvent(
          tx,
          {
            action: 'role.assigned',
            entityType: 'user_role_assignment',
            entityId: userId,
            after: { userId, roleId: companion.id, branchId: null },
            reason: `Acompaña al rol ${target.name} (create-user)`,
          },
          context,
        );
      }
    }
    if (isAdmin) {
      await recordAuditEvent(
        tx,
        {
          action: 'user.admin_created',
          entityType: 'app_user',
          entityId: userId,
          after: { username: input.username, status: 'PENDING_PASSWORD_CHANGE' },
          reason: 'Administrador adicional (create-user --confirm)',
        },
        context,
      );
    }

    return { userId, temporaryPassword, expiresAt: user!.passwordExpiresAt! };
  });
}

// La temporal sale solo por la salida estándar, nunca por el logger: se entrega en persona o por un
// canal cifrado.
export function printCreatedUser(
  username: string,
  result: CreateUserResult,
  write: (text: string) => void = (text) => {
    process.stdout.write(text);
  },
): void {
  write(
    [
      `Usuario "${username}" creado.`,
      `  Contraseña temporal (se muestra una sola vez): ${result.temporaryPassword}`,
      `  Vence: ${result.expiresAt.toISOString()}`,
      'Entrégala en persona o por un canal cifrado, nunca por chat en claro.',
      'Debe cambiarla en el primer ingreso.',
      '',
    ].join('\n'),
  );
}
