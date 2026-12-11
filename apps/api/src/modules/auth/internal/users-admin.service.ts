import {
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  appUser,
  authSession,
  branch,
  type Database,
  permission,
  role,
  rolePermission,
  type Transaction,
  userMfa,
  userRoleAssignment,
} from '@sisrep/db';
import { ADMIN_ROLE_KEY, PROVISIONAL_COMPANION_ROLES } from '@sisrep/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { AuditService } from '../../../infra/audit/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { loadAccountState } from './account-state.js';
import { AuthPolicyService } from './auth-policy.js';
import type { RequestAuth } from './auth.guard.js';
import { resetMfaCounters } from './mfa-attempts.js';
import { clearMfa, MfaService } from './mfa.service.js';
import {
  AdminInvariantError,
  applyPasswordReset,
  assertAdminCanLogIn,
} from './password.service.js';
import type {
  assignRoleBody,
  createUserBody,
  deactivateBody,
  rolePermissionsBody,
  roleView,
  unassignRoleBody,
  userView,
} from './users-admin.schemas.js';

type UserView = z.infer<typeof userView>;
type RoleView = z.infer<typeof roleView>;

// Quién administra usuarios: el ADMIN de la tienda o el admin de plataforma (ADR-039), que no es un
// usuario de la tienda y sí puede dar el rol ADMIN.
export interface UserActor {
  organizationId: string;
  userId: string | null;
  platform: boolean;
}

const actorOf = (auth: RequestAuth): UserActor => ({
  organizationId: auth.account.organizationId,
  userId: auth.account.id,
  platform: false,
});

const fail = (status: HttpStatus, code: string, message: string) =>
  new PublicHttpError(status, code, message);

// Gestión de usuarios y roles desde la interfaz (OLEADA 3, ADR-032). Solo ADMIN, y toda acción que
// cambia algo pide además el paso reciente (un TOTP de los últimos minutos). Reglas que no se pueden
// saltar desde aquí: no se desactiva ni se degrada a uno mismo, ni al último ADMIN que puede entrar; el
// rol ADMIN no se da ni se edita por la interfaz (solo por consola, con --confirm). Las contraseñas
// temporales salen una sola vez en la respuesta y no pasan por el registro ni por la auditoría.
@Injectable()
export class UsersAdminService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly mfa: MfaService,
    private readonly policies: AuthPolicyService,
    private readonly audit: AuditService,
  ) {}

  // --- lectura ----------------------------------------------------------------------------------

  async options(auth: RequestAuth) {
    this.requireAdmin(auth);
    return this.optionsFor(actorOf(auth));
  }

  async optionsFor(actor: UserActor) {
    const orgId = actor.organizationId;
    const roles = await this.db
      .select({ id: role.id, name: role.name, scope: role.scope, systemKey: role.systemKey })
      .from(role)
      .where(eq(role.organizationId, orgId))
      .orderBy(asc(role.name));
    const branches = await this.db
      .select({ id: branch.id, code: branch.code, name: branch.name })
      .from(branch)
      .where(and(eq(branch.organizationId, orgId), eq(branch.active, true)))
      .orderBy(asc(branch.name));
    return {
      roles: roles.map((r) => ({
        id: r.id,
        name: r.name,
        scope: r.scope,
        isAdminRole: r.systemKey === ADMIN_ROLE_KEY,
      })),
      branches,
    };
  }

  async list(auth: RequestAuth): Promise<{ items: UserView[] }> {
    this.requireAdmin(auth);
    return this.listFor(actorOf(auth));
  }

  async listFor(actor: UserActor): Promise<{ items: UserView[] }> {
    return { items: await this.views(actor, null) };
  }

  // --- altas y bajas ----------------------------------------------------------------------------

  async create(auth: RequestAuth, body: z.infer<typeof createUserBody>) {
    await this.requireAdminStepUp(auth);
    return this.createFor(actorOf(auth), body);
  }

  async createFor(actor: UserActor, body: z.infer<typeof createUserBody>) {
    const orgId = actor.organizationId;
    const [target] = await this.db
      .select({
        id: role.id,
        name: role.name,
        scope: role.scope,
        systemKey: role.systemKey,
        provisional: role.provisional,
      })
      .from(role)
      .where(and(eq(role.organizationId, orgId), eq(role.id, body.roleId)));
    if (!target) throw new NotFoundException();
    if (!actor.platform) this.rejectAdminRole(target.systemKey);
    const policy = await this.policies.get(orgId);
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.hasher.hash(temporaryPassword);

    const userId = await this.db.transaction(async (tx) => {
      const branchId = await this.branchFor(tx, orgId, target.scope, body.branchId);
      const [taken] = await tx
        .select({ id: appUser.id })
        .from(appUser)
        .where(
          and(
            eq(appUser.organizationId, orgId),
            sql`lower(${appUser.username}) = lower(${body.username})`,
          ),
        );
      if (taken) {
        throw fail(
          HttpStatus.CONFLICT,
          'USERNAME_TAKEN',
          `El usuario "${body.username}" ya existe.`,
        );
      }
      const [user] = await tx
        .insert(appUser)
        .values({
          organizationId: orgId,
          username: body.username,
          fullName: body.fullName,
          passwordHash,
          status: 'PENDING_PASSWORD_CHANGE',
          passwordExpiresAt: sql`now() + make_interval(hours => ${policy.temporaryPasswordHours})`,
        })
        .returning({ id: appUser.id });
      const id = user!.id;
      await tx.insert(userRoleAssignment).values({ userId: id, roleId: target.id, branchId });
      await this.audit.record(
        tx,
        {
          action: 'user.created',
          entityType: 'app_user',
          entityId: id,
          after: {
            username: body.username,
            fullName: body.fullName,
            status: 'PENDING_PASSWORD_CHANGE',
            roles: [{ name: target.name, scope: target.scope }],
          },
          reason: 'Alta desde la pantalla de usuarios',
        },
        { organizationId: actor.organizationId },
      );
      await this.audit.record(
        tx,
        {
          action: 'role.assigned',
          entityType: 'user_role_assignment',
          entityId: id,
          after: { userId: id, roleId: target.id, branchId },
          reason: 'Alta desde la pantalla de usuarios',
        },
        { organizationId: actor.organizationId },
      );
      // Vendedor y Almacenista llevan además sus roles de organización (ADR-006 §4).
      const companionNames = target.provisional
        ? (PROVISIONAL_COMPANION_ROLES[target.name] ?? [])
        : [];
      if (companionNames.length > 0) {
        const companions = await tx
          .select({ id: role.id })
          .from(role)
          .where(
            and(
              eq(role.organizationId, orgId),
              eq(role.scope, 'ORGANIZATION'),
              eq(role.provisional, true),
              inArray(
                sql`lower(${role.name})`,
                companionNames.map((n) => n.toLowerCase()),
              ),
            ),
          );
        for (const companion of companions) {
          await tx
            .insert(userRoleAssignment)
            .values({ userId: id, roleId: companion.id, branchId: null });
          await this.audit.record(
            tx,
            {
              action: 'role.assigned',
              entityType: 'user_role_assignment',
              entityId: id,
              after: { userId: id, roleId: companion.id, branchId: null },
              reason: `Acompaña al rol ${target.name}`,
            },
            { organizationId: actor.organizationId },
          );
        }
      }
      return id;
    });
    const [view] = await this.views(actor, userId);
    const [row] = await this.db
      .select({ expiresAt: appUser.passwordExpiresAt })
      .from(appUser)
      .where(eq(appUser.id, userId));
    return { user: view!, temporaryPassword, expiresAt: row!.expiresAt!.toISOString() };
  }

  async deactivate(auth: RequestAuth, id: string, body: z.infer<typeof deactivateBody>) {
    await this.requireAdminStepUp(auth);
    return this.deactivateFor(actorOf(auth), id, body);
  }

  async deactivateFor(actor: UserActor, id: string, body: z.infer<typeof deactivateBody>) {
    const target = await this.targetOf(actor, id);
    if (target.id === actor.userId) {
      throw fail(
        HttpStatus.CONFLICT,
        'CANNOT_DEACTIVATE_SELF',
        'No puedes desactivar tu propia cuenta.',
      );
    }
    if (target.status === 'DISABLED') {
      throw fail(HttpStatus.CONFLICT, 'USER_ALREADY_DISABLED', 'El usuario ya está desactivado.');
    }
    await this.db.transaction(async (tx) => {
      if (target.isAdmin) await this.lockAdmins(tx, actor.organizationId);
      await tx.update(appUser).set({ status: 'DISABLED' }).where(eq(appUser.id, id));
      const revoked = await tx
        .update(authSession)
        .set({ revokedAt: sql`now()`, revokedReason: 'USER_DISABLED' })
        .where(and(eq(authSession.userId, id), isNull(authSession.revokedAt)))
        .returning({ id: authSession.id });
      await this.audit.record(
        tx,
        {
          action: 'user.deactivated',
          entityType: 'app_user',
          entityId: id,
          before: { status: target.status },
          after: { status: 'DISABLED' },
          reason: `${body.reason} (${revoked.length} sesiones revocadas)`,
        },
        { organizationId: actor.organizationId },
      );
      // Un ADMIN que deja de poder entrar no puede ser el último.
      if (target.isAdmin) await this.keepOneAdmin(tx, actor.organizationId);
    });
    return (await this.views(actor, id))[0]!;
  }

  async reactivate(auth: RequestAuth, id: string) {
    await this.requireAdminStepUp(auth);
    return this.reactivateFor(actorOf(auth), id);
  }

  async reactivateFor(actor: UserActor, id: string) {
    const target = await this.targetOf(actor, id);
    if (target.status !== 'DISABLED') {
      throw fail(HttpStatus.CONFLICT, 'USER_NOT_DISABLED', 'El usuario no está desactivado.');
    }
    // Vuelve con una contraseña temporal nueva, como en un reset: quien se desactivó pudo tener la
    // contraseña expuesta, y la anterior no se reutiliza.
    const policy = await this.policies.get(actor.organizationId);
    const temporaryPassword = generateTemporaryPassword();
    const temporaryHash = await this.hasher.hash(temporaryPassword);
    await this.db.transaction(async (tx) => {
      await tx
        .update(appUser)
        .set({
          status: 'PENDING_PASSWORD_CHANGE',
          passwordHash: temporaryHash,
          passwordExpiresAt: sql`now() + make_interval(hours => ${policy.temporaryPasswordHours})`,
          failedLoginCount: 0,
        })
        .where(eq(appUser.id, id));
      await resetMfaCounters(tx, target, 'PASSWORD_RESET');
      await this.audit.record(
        tx,
        {
          action: 'user.reactivated',
          entityType: 'app_user',
          entityId: id,
          before: { status: 'DISABLED' },
          after: { status: 'PENDING_PASSWORD_CHANGE' },
          reason: 'Reactivado con una contraseña temporal nueva',
        },
        { organizationId: actor.organizationId },
      );
    });
    const [row] = await this.db
      .select({ expiresAt: appUser.passwordExpiresAt })
      .from(appUser)
      .where(eq(appUser.id, id));
    return {
      user: (await this.views(actor, id))[0]!,
      temporaryPassword,
      expiresAt: row!.expiresAt!.toISOString(),
    };
  }

  // --- roles de un usuario ----------------------------------------------------------------------

  async assignRole(auth: RequestAuth, id: string, body: z.infer<typeof assignRoleBody>) {
    await this.requireAdminStepUp(auth);
    return this.assignRoleFor(actorOf(auth), id, body);
  }

  async assignRoleFor(actor: UserActor, id: string, body: z.infer<typeof assignRoleBody>) {
    const orgId = actor.organizationId;
    await this.targetOf(actor, id);
    const [target] = await this.db
      .select({ id: role.id, name: role.name, scope: role.scope, systemKey: role.systemKey })
      .from(role)
      .where(and(eq(role.organizationId, orgId), eq(role.id, body.roleId)));
    if (!target) throw new NotFoundException();
    if (!actor.platform) this.rejectAdminRole(target.systemKey);
    await this.db.transaction(async (tx) => {
      const branchId = await this.branchFor(tx, orgId, target.scope, body.branchId);
      const [same] = await tx
        .select({ id: userRoleAssignment.id })
        .from(userRoleAssignment)
        .where(
          and(
            eq(userRoleAssignment.userId, id),
            eq(userRoleAssignment.roleId, target.id),
            branchId === null
              ? isNull(userRoleAssignment.branchId)
              : eq(userRoleAssignment.branchId, branchId),
          ),
        );
      if (same) {
        throw fail(HttpStatus.CONFLICT, 'ALREADY_ASSIGNED', 'El usuario ya tiene ese rol allí.');
      }
      await tx.insert(userRoleAssignment).values({ userId: id, roleId: target.id, branchId });
      await this.bumpPermVersion(tx, [id]);
      await this.audit.record(
        tx,
        {
          action: 'role.assigned',
          entityType: 'user_role_assignment',
          entityId: id,
          after: { userId: id, roleId: target.id, branchId },
          reason: `${body.reason} (rol ${target.name} asignado)`,
        },
        { organizationId: actor.organizationId },
      );
    });
    return (await this.views(actor, id))[0]!;
  }

  async unassignRole(
    auth: RequestAuth,
    id: string,
    assignmentId: string,
    body: z.infer<typeof unassignRoleBody>,
  ) {
    await this.requireAdminStepUp(auth);
    return this.unassignRoleFor(actorOf(auth), id, assignmentId, body);
  }

  async unassignRoleFor(
    actor: UserActor,
    id: string,
    assignmentId: string,
    body: z.infer<typeof unassignRoleBody>,
  ) {
    const target = await this.targetOf(actor, id);
    await this.db.transaction(async (tx) => {
      const [assignment] = await tx
        .select({
          id: userRoleAssignment.id,
          roleId: userRoleAssignment.roleId,
          branchId: userRoleAssignment.branchId,
          roleName: role.name,
          systemKey: role.systemKey,
        })
        .from(userRoleAssignment)
        .innerJoin(role, eq(role.id, userRoleAssignment.roleId))
        .where(and(eq(userRoleAssignment.id, assignmentId), eq(userRoleAssignment.userId, id)));
      if (!assignment) throw new NotFoundException();
      const degradesAdmin = assignment.systemKey === ADMIN_ROLE_KEY;
      if (degradesAdmin) await this.lockAdmins(tx, actor.organizationId);
      if (degradesAdmin && target.id === actor.userId) {
        throw fail(
          HttpStatus.CONFLICT,
          'CANNOT_DEGRADE_SELF',
          'No puedes quitarte a ti mismo el rol de administrador.',
        );
      }
      await tx.delete(userRoleAssignment).where(eq(userRoleAssignment.id, assignmentId));
      await this.bumpPermVersion(tx, [id]);
      await this.audit.record(
        tx,
        {
          action: 'role.unassigned',
          entityType: 'user_role_assignment',
          entityId: id,
          before: { userId: id, roleId: assignment.roleId, branchId: assignment.branchId },
          reason: `${body.reason} (rol ${assignment.roleName} quitado)`,
        },
        { organizationId: actor.organizationId },
      );
      if (degradesAdmin) await this.keepOneAdmin(tx, actor.organizationId);
    });
    return (await this.views(actor, id))[0]!;
  }

  // --- credenciales de otro (solo la plataforma: la tienda usa PasswordService y MfaService) ------

  async resetPasswordFor(actor: UserActor, id: string) {
    const target = await this.targetOf(actor, id);
    const policy = await this.policies.get(actor.organizationId);
    const temporaryPassword = generateTemporaryPassword();
    const temporaryHash = await this.hasher.hash(temporaryPassword);
    const expiresAt = await this.db.transaction((tx) =>
      applyPasswordReset(tx, target, temporaryHash, policy.temporaryPasswordHours, (event) =>
        this.audit.record(tx, event, { organizationId: actor.organizationId }),
      ),
    );
    return { temporaryPassword, expiresAt: expiresAt.toISOString() };
  }

  async resetMfaFor(actor: UserActor, id: string): Promise<void> {
    const target = await this.targetOf(actor, id);
    await this.db.transaction((tx) =>
      clearMfa(tx, target, (event) =>
        this.audit.record(tx, event, { organizationId: actor.organizationId }),
      ),
    );
  }

  // --- roles y permisos -------------------------------------------------------------------------

  async roles(auth: RequestAuth) {
    this.requireAdmin(auth);
    const orgId = auth.account.organizationId;
    const roles = await this.db
      .select({
        id: role.id,
        name: role.name,
        scope: role.scope,
        systemKey: role.systemKey,
        provisional: role.provisional,
        // Con una sola tabla en el from, drizzle escribe ${role.id} sin calificar y se leería como el id
        // de la asignación: la tabla va con su nombre.
        userCount: sql<number>`(select count(distinct a.user_id)::int from user_role_assignment a
          join app_user u on u.id = a.user_id
          where a.role_id = "role"."id" and not u.is_support)`,
      })
      .from(role)
      .where(eq(role.organizationId, orgId))
      .orderBy(sql`${role.systemKey} is null`, asc(role.name));
    const granted = await this.db
      .select({ roleId: rolePermission.roleId, key: rolePermission.permissionKey })
      .from(rolePermission)
      .innerJoin(role, eq(role.id, rolePermission.roleId))
      .where(eq(role.organizationId, orgId));
    const permissions = await this.db
      .select()
      .from(permission)
      .orderBy(asc(permission.module), asc(permission.key));
    return {
      roles: roles.map((r): RoleView => ({
        id: r.id,
        name: r.name,
        scope: r.scope,
        isAdminRole: r.systemKey === ADMIN_ROLE_KEY,
        provisional: r.provisional,
        userCount: Number(r.userCount),
        permissions: granted
          .filter((g) => g.roleId === r.id)
          .map((g) => g.key)
          .sort(),
        locked: r.systemKey === ADMIN_ROLE_KEY,
      })),
      permissions,
    };
  }

  async setRolePermissions(
    auth: RequestAuth,
    roleId: string,
    body: z.infer<typeof rolePermissionsBody>,
  ) {
    await this.requireAdminStepUp(auth);
    const orgId = auth.account.organizationId;
    await this.db.transaction(async (tx) => {
      // Cerrojo del rol: dos ediciones a la vez se turnan.
      const [target] = await tx
        .select({ id: role.id, name: role.name, scope: role.scope, systemKey: role.systemKey })
        .from(role)
        .where(and(eq(role.organizationId, orgId), eq(role.id, roleId)))
        .for('update');
      if (!target) throw new NotFoundException();
      if (target.systemKey === ADMIN_ROLE_KEY) {
        throw fail(
          HttpStatus.CONFLICT,
          'ROLE_LOCKED',
          'Los permisos del rol de administrador no se cambian desde la pantalla.',
        );
      }
      const wanted = [...new Set(body.permissions)].sort();
      const known = await tx.select().from(permission);
      const byKey = new Map(known.map((p) => [p.key, p]));
      const unknown = wanted.filter((k) => !byKey.has(k));
      if (unknown.length > 0) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'UNKNOWN_PERMISSION',
          `Permisos que no existen: ${unknown.join(', ')}.`,
        );
      }
      // Un rol de sucursal no otorga permisos de organización (ADR-006 §4).
      const misplaced = wanted.filter(
        (k) => target.scope === 'BRANCH' && byKey.get(k)!.scope === 'ORGANIZATION',
      );
      if (misplaced.length > 0) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'ORGANIZATION_PERMISSION_IN_BRANCH_ROLE',
          `Un rol de sucursal no puede dar permisos de toda la organización: ${misplaced.join(', ')}.`,
        );
      }
      const current = (
        await tx
          .select({ key: rolePermission.permissionKey })
          .from(rolePermission)
          .where(eq(rolePermission.roleId, roleId))
      )
        .map((r) => r.key)
        .sort();
      const added = wanted.filter((k) => !current.includes(k));
      const removed = current.filter((k) => !wanted.includes(k));
      if (added.length === 0 && removed.length === 0) return;
      if (removed.length > 0) {
        await tx
          .delete(rolePermission)
          .where(
            and(eq(rolePermission.roleId, roleId), inArray(rolePermission.permissionKey, removed)),
          );
      }
      if (added.length > 0) {
        await tx
          .insert(rolePermission)
          .values(added.map((permissionKey) => ({ roleId, permissionKey })));
      }
      const holders = await tx
        .selectDistinct({ id: userRoleAssignment.userId })
        .from(userRoleAssignment)
        .where(eq(userRoleAssignment.roleId, roleId));
      await this.bumpPermVersion(
        tx,
        holders.map((h) => h.id),
      );
      await this.audit.record(tx, {
        action: 'role.permissions_changed',
        entityType: 'role',
        entityId: roleId,
        before: { name: target.name, permissions: current },
        after: { name: target.name, permissions: wanted },
        reason: `${body.reason} (+${added.length} −${removed.length}; ${holders.length} usuarios)`,
      });
    });
    return this.roles(auth);
  }

  // --- internos ---------------------------------------------------------------------------------

  private requireAdmin(auth: RequestAuth): void {
    if (!auth.account.isAdmin) throw new ForbiddenException();
  }

  /** ADMIN con paso reciente (ADR-025 §2), antes de cambiar nada. */
  private async requireAdminStepUp(auth: RequestAuth): Promise<void> {
    this.requireAdmin(auth);
    await this.mfa.requireStepUp(auth);
  }

  private rejectAdminRole(systemKey: string | null): void {
    if (systemKey === ADMIN_ROLE_KEY) {
      throw fail(
        HttpStatus.CONFLICT,
        'ADMIN_ROLE_CONSOLE_ONLY',
        'El rol de administrador solo se da por consola (create-user --confirm).',
      );
    }
  }

  private async targetOf(actor: UserActor, id: string) {
    const target = await loadAccountState(this.db, id).catch(() => null);
    if (!target || target.organizationId !== actor.organizationId || target.isSupport) {
      throw new NotFoundException();
    }
    return target;
  }

  /** Sucursal del alta o la asignación según el alcance del rol (ADR-006 §1). */
  private async branchFor(
    tx: Transaction,
    organizationId: string,
    scope: 'ORGANIZATION' | 'BRANCH',
    branchId: string | undefined,
  ): Promise<string | null> {
    if (scope === 'ORGANIZATION') {
      if (branchId) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'BRANCH_NOT_ALLOWED',
          'Ese rol es de toda la organización: no lleva sucursal.',
        );
      }
      return null;
    }
    if (!branchId) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRANCH_REQUIRED',
        'Ese rol es de sucursal: elige la sucursal.',
      );
    }
    const [found] = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(
        and(
          eq(branch.organizationId, organizationId),
          eq(branch.id, branchId),
          eq(branch.active, true),
        ),
      );
    if (!found) {
      throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'BRANCH_NOT_FOUND', 'La sucursal no existe.');
    }
    return found.id;
  }

  /**
   * Turno para quitarle el acceso a un ADMIN: sin esto, dos ADMIN que se desactivan entre sí a la vez
   * verían cada uno al otro todavía activo y la organización quedaría sin ninguno.
   */
  static adminLockKey = (organizationId: string): string => `admin-invariant:${organizationId}`;
  private async lockAdmins(tx: Transaction, organizationId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${UsersAdminService.adminLockKey(organizationId)}, 0))`,
    );
  }

  /** Siempre queda un ADMIN que puede entrar (ADR-024 §7); si no, se deshace la operación entera. */
  private async keepOneAdmin(tx: Transaction, organizationId: string): Promise<void> {
    try {
      await assertAdminCanLogIn(tx, organizationId);
    } catch (error) {
      if (error instanceof AdminInvariantError) {
        throw fail(
          HttpStatus.CONFLICT,
          'LAST_ADMIN',
          'Es el último administrador que puede entrar: la organización no puede quedar sin uno.',
        );
      }
      throw error;
    }
  }

  /** Los permisos viajan en el token: subir perm_version lo invalida y se recalculan al refrescar. */
  private async bumpPermVersion(tx: Transaction, userIds: readonly string[]): Promise<void> {
    if (userIds.length === 0) return;
    await tx
      .update(appUser)
      .set({ permVersion: sql`${appUser.permVersion} + 1` })
      .where(inArray(appUser.id, [...userIds]));
  }

  private async views(actor: UserActor, onlyId: string | null): Promise<UserView[]> {
    const orgId = actor.organizationId;
    const users = await this.db
      .select({
        id: appUser.id,
        username: appUser.username,
        fullName: appUser.fullName,
        status: appUser.status,
        passwordExpiresAt: appUser.passwordExpiresAt,
        hasMfa: sql<boolean>`${userMfa.confirmedAt} is not null`,
      })
      .from(appUser)
      .leftJoin(userMfa, eq(userMfa.userId, appUser.id))
      .where(
        and(
          eq(appUser.organizationId, orgId),
          eq(appUser.isSupport, false),
          onlyId ? eq(appUser.id, onlyId) : undefined,
        ),
      )
      .orderBy(asc(appUser.username))
      .limit(500);
    const ids = users.map((u) => u.id);
    const assignments =
      ids.length === 0
        ? []
        : await this.db
            .select({
              id: userRoleAssignment.id,
              userId: userRoleAssignment.userId,
              roleId: role.id,
              roleName: role.name,
              roleScope: role.scope,
              systemKey: role.systemKey,
              branchId: userRoleAssignment.branchId,
              branchName: branch.name,
            })
            .from(userRoleAssignment)
            .innerJoin(role, eq(role.id, userRoleAssignment.roleId))
            .leftJoin(branch, eq(branch.id, userRoleAssignment.branchId))
            .where(inArray(userRoleAssignment.userId, ids))
            .orderBy(asc(role.name), asc(branch.name));
    // Cuántos ADMIN pueden entrar hoy: el último no se desactiva ni se degrada.
    const [admins] = await this.db
      .execute<{ n: string }>(
        sql`
      select count(distinct u.id) as n from app_user u
      join user_role_assignment a on a.user_id = u.id
      join role r on r.id = a.role_id
      where u.organization_id = ${orgId} and r.system_key = ${ADMIN_ROLE_KEY}
        and not u.is_support
        and (u.status = 'ACTIVE' or (u.status = 'PENDING_PASSWORD_CHANGE'
             and (u.password_expires_at is null or u.password_expires_at > now())))`,
      )
      .then((r) => r.rows);
    const ableAdmins = Number(admins?.n ?? 0);
    return users.map((u): UserView => {
      const mine = assignments.filter((a) => a.userId === u.id);
      const isAdmin = mine.some((a) => a.systemKey === ADMIN_ROLE_KEY);
      const isSelf = u.id === actor.userId;
      const canEnter =
        u.status === 'ACTIVE' ||
        (u.status === 'PENDING_PASSWORD_CHANGE' &&
          (u.passwordExpiresAt === null || u.passwordExpiresAt.getTime() > Date.now()));
      const lastAdmin = isAdmin && canEnter && ableAdmins <= 1;
      return {
        id: u.id,
        username: u.username,
        fullName: u.fullName,
        status: u.status,
        isAdmin,
        hasMfa: u.hasMfa,
        isSelf,
        passwordExpiresAt: u.passwordExpiresAt ? u.passwordExpiresAt.toISOString() : null,
        assignments: mine.map((a) => ({
          id: a.id,
          roleId: a.roleId,
          roleName: a.roleName,
          roleScope: a.roleScope,
          isAdminRole: a.systemKey === ADMIN_ROLE_KEY,
          branchId: a.branchId,
          branchName: a.branchName,
        })),
        can: {
          deactivate: !isSelf && u.status !== 'DISABLED' && !lastAdmin,
          reactivate: u.status === 'DISABLED',
          resetPassword: !isSelf,
          resetMfa: !isSelf && u.hasMfa,
        },
      };
    });
  }
}
