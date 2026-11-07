import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { appUser, type Database, organization } from '@sisrep/db';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { PasswordHasher } from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { defaultBranchId, loadAccountState } from './account-state.js';
import { AuthPolicyService } from './auth-policy.js';
import { CredentialAttempts, LOGIN_ATTEMPT_REASONS, loginFailed } from './credential-attempts.js';
import { normalizePassword } from './password-policy.js';
import { type ClientMeta, type IssuedTokens, SessionService } from './session.service.js';

export { LOGIN_ATTEMPT_REASONS, LoginThrottledError, loginFailed } from './credential-attempts.js';

export interface LoginInput {
  username: string;
  password: string;
  organization?: string | undefined;
}

@Injectable()
export class LoginService implements OnModuleInit {
  // Hash de una contraseña que nadie conoce: un usuario inexistente se verifica igual contra él,
  // con los mismos parámetros, para que el tiempo no revele si existe (ADR-005 §1).
  private dummyHash = '';

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly policies: AuthPolicyService,
    private readonly attempts: CredentialAttempts,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hasher.hash(randomBytes(32).toString('base64url'));
  }

  // Verifica una contraseña contra el hash de la cuenta, o contra el de relleno si no existe: así
  // tarda lo mismo en los dos casos. La contraseña se normaliza a NFKC (ADR-024 §2).
  verifyOrDummy(passwordHash: string | undefined, password: string): Promise<boolean> {
    return this.hasher.verify(passwordHash ?? this.dummyHash, normalizePassword(password));
  }

  async login(input: LoginInput, meta: ClientMeta): Promise<IssuedTokens> {
    const organizationId = await this.resolveOrganization(input.organization);
    const policy = await this.policies.get(organizationId);

    // 1. Reserva del turno (ADR-023): lanza LoginThrottledError si llega antes de tiempo.
    const attemptId = await this.attempts.reserve(
      { organizationId, username: input.username, ip: meta.ip },
      policy,
    );

    // 2. Verificación, fuera de la transacción: siempre se verifica una contraseña, exista o no el
    //    usuario.
    const [user] = organizationId
      ? await this.db
          .select({
            id: appUser.id,
            passwordHash: appUser.passwordHash,
            status: appUser.status,
            passwordExpiresAt: appUser.passwordExpiresAt,
          })
          .from(appUser)
          .where(
            and(
              eq(appUser.organizationId, organizationId),
              sql`lower(${appUser.username}) = lower(${input.username})`,
            ),
          )
      : [];
    const passwordOk = await this.verifyOrDummy(user?.passwordHash, input.password);
    // ADR-024 §3: el vencimiento se mira recién después del hash, para que el tiempo de una temporal
    // vencida sea el mismo que el de una contraseña incorrecta.
    const expired =
      user?.status === 'PENDING_PASSWORD_CHANGE' &&
      user.passwordExpiresAt !== null &&
      user.passwordExpiresAt.getTime() <= Date.now();
    const reason = !user
      ? LOGIN_ATTEMPT_REASONS.unknownUser
      : user.status === 'DISABLED'
        ? LOGIN_ATTEMPT_REASONS.disabled
        : !passwordOk
          ? LOGIN_ATTEMPT_REASONS.badCredentials
          : expired
            ? LOGIN_ATTEMPT_REASONS.tempExpired
            : LOGIN_ATTEMPT_REASONS.success;

    // 3. Cierre del intento reservado.
    if (reason !== LOGIN_ATTEMPT_REASONS.success || !user || !organizationId) {
      await this.attempts.fail(
        attemptId,
        reason,
        user && organizationId ? { id: user.id, organizationId } : null,
        policy,
      );
      throw loginFailed();
    }

    const newHash = this.hasher.needsRehash(user.passwordHash)
      ? await this.hasher.hash(normalizePassword(input.password))
      : null;

    return this.db.transaction(async (tx) => {
      const account = (await loadAccountState(tx, user.id))!;
      // R-04: una cuenta que todavía no terminó de entrar (pendiente de cambio de contraseña, o con
      // 2FA por verificar o enrolar si es ADMIN) tiene un acierto parcial. No reinicia contadores ni
      // hace conocida la IP: eso lo hace el cambio exitoso o el 2FA correcto
      // (CredentialAttempts.recordFullLogin).
      const partial =
        account.status === 'PENDING_PASSWORD_CHANGE' || account.mfaConfirmed || account.isAdmin;
      await this.attempts.close(
        tx,
        attemptId,
        user.id,
        partial ? LOGIN_ATTEMPT_REASONS.partial : reason,
        true,
      );
      if (!partial || newHash !== null) {
        await tx
          .update(appUser)
          .set({
            ...(!partial && { failedLoginCount: 0, lastLoginAt: sql`now()` }),
            ...(newHash !== null && { passwordHash: newHash }),
          })
          .where(eq(appUser.id, user.id));
      }

      const branchId = await defaultBranchId(tx, account);
      const tokens = await this.sessions.create(tx, account, branchId, meta);
      await this.audit.record(
        tx,
        {
          action: 'auth.login_succeeded',
          entityType: 'auth_session',
          entityId: tokens.sessionId,
          after: { activeBranchId: branchId },
        },
        { organizationId, actorUserId: user.id },
      );
      return tokens;
    });
  }

  // Con una sola organización, el servidor la resuelve; con más de una, el login exige su slug.
  // Un slug desconocido sigue el camino del usuario inexistente (mismo 401).
  private async resolveOrganization(slug: string | undefined): Promise<string | null> {
    const orgs = await this.db
      .select({ id: organization.id, slug: organization.slug })
      .from(organization)
      .limit(2);
    if (orgs.length === 1) {
      return slug === undefined || orgs[0]!.slug === slug ? orgs[0]!.id : null;
    }
    if (orgs.length === 0) return null;
    if (slug === undefined) {
      throw new PublicHttpError(400, 'ORGANIZATION_REQUIRED', 'Indica la organización.');
    }
    const [match] = await this.db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, slug));
    return match?.id ?? null;
  }
}
