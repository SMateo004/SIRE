import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  appUser,
  authSession,
  type Database,
  organization,
  role,
  type Transaction,
  userRoleAssignment,
} from '@sisrep/db';
import { ADMIN_ROLE_KEY } from '@sisrep/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { AuditService, type AuditEventInput } from '../../../infra/audit/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { ValidationError } from '../../../infra/http/index.js';
import { PermissionService } from '../../access/index.js';
import { type AccountState, defaultBranchId, loadAccountState, scopeFor } from './account-state.js';
import { AuthPolicyService } from './auth-policy.js';
import type { RequestAuth } from './auth.guard.js';
import { CredentialAttempts, LOGIN_ATTEMPT_REASONS, loginFailed } from './credential-attempts.js';
import { LoginService } from './login.service.js';
import { resetMfaCounters } from './mfa-attempts.js';
import { MfaService } from './mfa.service.js';
import { normalizePassword, type PasswordIssue, PasswordPolicy } from './password-policy.js';
import { type ClientMeta, type IssuedTokens, SessionService } from './session.service.js';

export const ISSUE_MESSAGES: Record<PasswordIssue, string> = {
  TOO_SHORT: 'Debe tener al menos 12 caracteres.',
  TOO_LONG: 'Debe tener como máximo 128 caracteres.',
  SAME_AS_CURRENT: 'Debe ser distinta de la actual.',
  CONTAINS_USERNAME: 'No puede contener el nombre de usuario.',
  COMMON: 'Es una contraseña demasiado común.',
  TOO_WEAK: 'Es demasiado fácil de adivinar. Prueba con una frase más larga.',
};

export class AdminInvariantError extends ConflictException {}

// ADR-024 §7: siempre queda al menos un ADMIN que puede iniciar sesión (ACTIVE, o
// PENDING_PASSWORD_CHANGE con una temporal vigente). Se comprueba dentro de la transacción que podría
// romperla, antes de confirmar.
export async function assertAdminCanLogIn(tx: Transaction, organizationId: string): Promise<void> {
  const [row] = await tx
    .execute<{ n: string }>(
      sql`
    select count(distinct ${appUser.id}) as n
    from ${appUser}
    join ${userRoleAssignment} on ${userRoleAssignment.userId} = ${appUser.id}
    join ${role} on ${role.id} = ${userRoleAssignment.roleId}
    where ${appUser.organizationId} = ${organizationId}
      and ${role.systemKey} = ${ADMIN_ROLE_KEY}
      and not ${appUser.isSupport}
      and (${appUser.status} = 'ACTIVE'
           or (${appUser.status} = 'PENDING_PASSWORD_CHANGE'
               and (${appUser.passwordExpiresAt} is null or ${appUser.passwordExpiresAt} > now())))
  `,
    )
    .then((r) => r.rows);
  if (Number(row?.n ?? 0) === 0) {
    throw new AdminInvariantError('La operación dejaría a la organización sin un administrador.');
  }
}

export interface PasswordResetTarget {
  id: string;
  organizationId: string;
}

// Efecto del reset (ADR-024 §5 y §6), compartido entre el endpoint y el comando reset-password:
// temporal con vencimiento, PENDING_PASSWORD_CHANGE, sesiones revocadas, contador de contraseña y los
// dos del 2FA en cero (R-04), evento de auditoría e invariante de ADMIN. Todo en la transacción recibida.
export async function applyPasswordReset(
  tx: Transaction,
  target: PasswordResetTarget,
  temporaryHash: string,
  temporaryPasswordHours: number,
  audit: (event: AuditEventInput) => Promise<void>,
): Promise<Date> {
  const [updated] = await tx
    .update(appUser)
    .set({
      passwordHash: temporaryHash,
      status: 'PENDING_PASSWORD_CHANGE',
      passwordExpiresAt: sql`now() + make_interval(hours => ${temporaryPasswordHours})`,
      failedLoginCount: 0,
    })
    .where(eq(appUser.id, target.id))
    .returning({ passwordExpiresAt: appUser.passwordExpiresAt });
  const revoked = await tx
    .update(authSession)
    .set({ revokedAt: sql`now()`, revokedReason: 'PASSWORD_RESET' })
    .where(and(eq(authSession.userId, target.id), isNull(authSession.revokedAt)))
    .returning({ id: authSession.id });
  await resetMfaCounters(tx, target, 'PASSWORD_RESET');
  await audit({
    action: 'auth.password_reset',
    entityType: 'app_user',
    entityId: target.id,
    after: { status: 'PENDING_PASSWORD_CHANGE', failedLoginCount: 0 },
    reason: `Contraseña temporal emitida; ${revoked.length} sesiones revocadas; contadores del 2FA en cero`,
  });
  await assertAdminCanLogIn(tx, target.organizationId);
  return updated!.passwordExpiresAt!;
}

export interface ResetResult {
  temporaryPassword: string;
  expiresAt: Date;
}

@Injectable()
export class PasswordService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly policy: PasswordPolicy,
    private readonly policies: AuthPolicyService,
    private readonly attempts: CredentialAttempts,
    private readonly logins: LoginService,
    private readonly sessions: SessionService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
    private readonly mfa: MfaService,
  ) {}

  // Confirma la contraseña actual de una cuenta con sesión, contando el intento en ADR-023. Devuelve
  // el hash verificado (para el UPDATE condicional). Lanza 401 o 429 si no corresponde.
  private async confirmCurrentPassword(
    account: AccountState,
    password: string,
    meta: ClientMeta,
  ): Promise<string> {
    const policy = await this.policies.get(account.organizationId);
    const attemptId = await this.attempts.reserve(
      { organizationId: account.organizationId, username: account.username, ip: meta.ip },
      policy,
    );
    const [row] = await this.db
      .select({ passwordHash: appUser.passwordHash })
      .from(appUser)
      .where(eq(appUser.id, account.id));
    if (!(await this.logins.verifyOrDummy(row?.passwordHash, password))) {
      await this.attempts.fail(
        attemptId,
        LOGIN_ATTEMPT_REASONS.badCredentials,
        { id: account.id, organizationId: account.organizationId },
        policy,
      );
      throw loginFailed();
    }
    await this.attempts.close(
      this.db,
      attemptId,
      account.id,
      account.status === 'PENDING_PASSWORD_CHANGE'
        ? LOGIN_ATTEMPT_REASONS.partial
        : LOGIN_ATTEMPT_REASONS.confirmed,
      true,
    );
    return row!.passwordHash;
  }

  private async validateNew(account: AccountState, password: string, current: string | null) {
    const [org] = await this.db
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, account.organizationId));
    const [user] = await this.db
      .select({ fullName: appUser.fullName })
      .from(appUser)
      .where(eq(appUser.id, account.id));
    const issues = this.policy.validate(password, {
      username: account.username,
      fullName: user?.fullName,
      organizationName: org?.name,
      currentPassword: current,
    });
    if (issues.length > 0) {
      throw new ValidationError(
        issues.map((i) => ({ path: 'newPassword', message: ISSUE_MESSAGES[i] })),
      );
    }
  }

  // ADR-031: renueva el paso reciente de la sesión con la contraseña. No cuenta como TOTP: no
  // habilita las acciones que exigen paso reciente con 2FA (ADR-025 §2).
  async reauthenticate(auth: RequestAuth, password: string, meta: ClientMeta): Promise<void> {
    await this.confirmCurrentPassword(auth.account, normalizePassword(password), meta);
    await this.db
      .update(authSession)
      .set({ passwordVerifiedAt: sql`now()` })
      .where(eq(authSession.id, auth.sessionId));
  }

  // ADR-024 §4.
  async changePassword(
    auth: RequestAuth,
    input: { currentPassword: string; newPassword: string },
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const current = normalizePassword(input.currentPassword);
    const next = normalizePassword(input.newPassword);
    const verifiedHash = await this.confirmCurrentPassword(auth.account, current, meta);
    await this.validateNew(auth.account, next, current);
    const newHash = await this.hasher.hash(next);

    return this.db.transaction(async (tx) => {
      // Condicional al hash verificado: de dos cambios simultáneos, gana uno; el otro ve otro hash.
      const [changed] = await tx
        .update(appUser)
        .set({
          passwordHash: newHash,
          status: sql`case when ${appUser.status} = 'PENDING_PASSWORD_CHANGE' then 'ACTIVE'::user_status else ${appUser.status} end`,
          passwordExpiresAt: null,
        })
        .where(and(eq(appUser.id, auth.account.id), eq(appUser.passwordHash, verifiedHash)))
        .returning({ id: appUser.id });
      if (!changed) throw loginFailed();

      await this.sessions.revokeAllInTx(tx, auth.account.id, 'PASSWORD_CHANGED');
      const account = (await loadAccountState(tx, auth.account.id))!;
      // Sin 2FA pendiente, el cambio exitoso es el login completo: reinicia contadores y la IP queda
      // conocida. Con 2FA pendiente, eso lo hace el 2FA correcto.
      if (scopeFor(account) === 'full') {
        await this.attempts.recordFullLogin(tx, account, meta.ip);
      }
      const branchId = auth.branchId ?? (await defaultBranchId(tx, account));
      const tokens = await this.sessions.create(tx, account, branchId, meta);
      // ADR-031: de las sesiones de esta cuenta, solo esta puede enrolar a un ADMIN sin 2FA.
      if (auth.account.status === 'PENDING_PASSWORD_CHANGE') {
        await tx
          .update(authSession)
          .set({ temporaryPasswordChangedAt: sql`now()` })
          .where(eq(authSession.id, tokens.sessionId));
      }
      await this.audit.record(
        tx,
        {
          action: 'auth.password_changed',
          entityType: 'app_user',
          entityId: account.id,
          after: { status: account.status },
          reason: 'Cambio de contraseña: todas las sesiones anteriores revocadas',
        },
        { organizationId: account.organizationId, actorUserId: account.id },
      );
      return tokens;
    });
  }

  // ADR-024 §5.
  async resetPassword(
    auth: RequestAuth,
    targetId: string,
    actorPassword: string,
    meta: ClientMeta,
  ): Promise<ResetResult> {
    const actor = auth.account;
    if (!(await this.permissions.has(actor, 'usuario.gestionar'))) throw new ForbiddenException();
    // ADR-025 §2: ADMIN con paso reciente, antes de gastar un intento de contraseña.
    await this.mfa.requireStepUp(auth);
    await this.confirmCurrentPassword(actor, normalizePassword(actorPassword), meta);

    const target = await loadAccountState(this.db, targetId).catch(() => null);
    if (!target || target.organizationId !== actor.organizationId || target.isSupport) {
      throw new NotFoundException();
    }
    if (target.id === actor.id) {
      throw new ConflictException('Para tu propia cuenta usa el cambio de contraseña.');
    }
    // Una cuenta ADMIN solo la resetea otro ADMIN, aunque otro rol tenga usuario.gestionar.
    if (target.isAdmin && !actor.isAdmin) throw new ForbiddenException();

    const policy = await this.policies.get(actor.organizationId);
    const temporaryPassword = generateTemporaryPassword();
    const temporaryHash = await this.hasher.hash(temporaryPassword);
    const expiresAt = await this.db.transaction((tx) =>
      applyPasswordReset(tx, target, temporaryHash, policy.temporaryPasswordHours, (event) =>
        this.audit.record(tx, event, {
          organizationId: actor.organizationId,
          actorUserId: actor.id,
        }),
      ),
    );
    return { temporaryPassword, expiresAt };
  }
}
