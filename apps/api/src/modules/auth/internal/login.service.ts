import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { appUser, type Database, loginAttempt, organization } from '@sisrep/db';
import { LOGIN_FAILED_MESSAGE } from '@sisrep/shared';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { PasswordHasher } from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { defaultBranchId, loadAccountState } from './account-state.js';
import { type AuthPolicy, AuthPolicyService, delaySecondsFor } from './auth-policy.js';
import { type ClientMeta, type IssuedTokens, SessionService } from './session.service.js';

// Motivos de login_attempt. UNLOCKED lo deja el comando unlock-user: cuenta como acierto, así el
// retraso y el bloqueo empiezan de cero.
export const LOGIN_ATTEMPT_REASONS = {
  success: 'SUCCESS',
  badCredentials: 'BAD_CREDENTIALS',
  unknownUser: 'UNKNOWN_USER',
  disabled: 'DISABLED',
  locked: 'LOCKED',
  unlocked: 'UNLOCKED',
} as const;

// Espera antes de responder (ADR-005 §4). Se inyecta para que los tests no duerman de verdad.
export const LOGIN_SLEEP = Symbol('LOGIN_SLEEP');
export type LoginSleep = (ms: number) => Promise<void>;
export const realSleep: LoginSleep = (ms) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

export interface LoginInput {
  username: string;
  password: string;
  organization?: string | undefined;
}

export const loginFailed = () => new PublicHttpError(401, 'LOGIN_FAILED', LOGIN_FAILED_MESSAGE);

export interface FailureCounters {
  pair: number;
  account: number;
  ip: number;
}

@Injectable()
export class LoginService implements OnModuleInit {
  // Hash de una contraseña que nadie conoce: un usuario inexistente se verifica igual contra él,
  // con los mismos parámetros, para que el tiempo no revele si existe (ADR-005 §1).
  private dummyHash = '';

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LOGIN_SLEEP) private readonly sleep: LoginSleep,
    private readonly hasher: PasswordHasher,
    private readonly policies: AuthPolicyService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hasher.hash(randomBytes(32).toString('base64url'));
  }

  async login(input: LoginInput, meta: ClientMeta): Promise<IssuedTokens> {
    const organizationId = await this.resolveOrganization(input.organization);
    const policy = await this.policies.get(organizationId);
    const counters = await this.failureCounters(input.username, meta.ip, policy);

    // El contador principal es el par (cuenta + IP); el de la IP solo puede aumentar la espera.
    const delay = Math.max(
      delaySecondsFor(counters.pair, policy.pairDelayThreshold, policy.maxDelaySeconds),
      delaySecondsFor(counters.ip, policy.ipDelayThreshold, policy.maxDelaySeconds),
    );
    await this.sleep(delay * 1000);

    const [user] = organizationId
      ? await this.db
          .select({
            id: appUser.id,
            passwordHash: appUser.passwordHash,
            status: appUser.status,
            lockedUntil: appUser.lockedUntil,
          })
          .from(appUser)
          .where(
            and(
              eq(appUser.organizationId, organizationId),
              sql`lower(${appUser.username}) = lower(${input.username})`,
            ),
          )
      : [];

    // Siempre se verifica una contraseña, exista o no el usuario y esté o no bloqueado.
    const passwordOk = await this.hasher.verify(
      user?.passwordHash ?? this.dummyHash,
      input.password,
    );
    const locked = user?.lockedUntil != null && user.lockedUntil.getTime() > Date.now();
    const reason = !user
      ? LOGIN_ATTEMPT_REASONS.unknownUser
      : user.status === 'DISABLED'
        ? LOGIN_ATTEMPT_REASONS.disabled
        : locked
          ? LOGIN_ATTEMPT_REASONS.locked
          : passwordOk
            ? LOGIN_ATTEMPT_REASONS.success
            : LOGIN_ATTEMPT_REASONS.badCredentials;

    if (reason !== LOGIN_ATTEMPT_REASONS.success || !user || !organizationId) {
      await this.recordFailure(input.username, meta, organizationId, user?.id ?? null, reason, {
        policy,
        accountFailures: counters.account + 1,
        alreadyLocked: locked,
      });
      throw loginFailed();
    }

    const newHash = this.hasher.needsRehash(user.passwordHash)
      ? await this.hasher.hash(input.password)
      : null;

    return this.db.transaction(async (tx) => {
      await tx.insert(loginAttempt).values({
        organizationId,
        usernameAttempted: input.username,
        userId: user.id,
        ip: meta.ip,
        success: true,
        reason: LOGIN_ATTEMPT_REASONS.success,
      });
      await tx
        .update(appUser)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: sql`now()`,
          ...(newHash !== null && { passwordHash: newHash }),
        })
        .where(eq(appUser.id, user.id));

      const account = (await loadAccountState(tx, user.id))!;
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

  // Fallos en la ventana posteriores al último acierto de la cuenta (o a su desbloqueo).
  async failureCounters(
    username: string,
    ip: string | null,
    policy: AuthPolicy,
  ): Promise<FailureCounters> {
    const result = await this.db.execute<{ pair: string; account: string; ip: string }>(sql`
      with since as (
        select greatest(
          now() - make_interval(mins => ${policy.windowMinutes}),
          coalesce(
            (select max(occurred_at) from ${loginAttempt}
             where lower(username_attempted) = lower(${username}) and success),
            '-infinity'::timestamptz
          )
        ) as t
      )
      select
        count(*) filter (where lower(username_attempted) = lower(${username})
                         and ip is not distinct from ${ip}::inet
                         and occurred_at > (select t from since)) as pair,
        count(*) filter (where lower(username_attempted) = lower(${username})
                         and occurred_at > (select t from since)) as account,
        count(*) filter (where ip is not distinct from ${ip}::inet) as ip
      from ${loginAttempt}
      where not success
        and occurred_at > now() - make_interval(mins => ${policy.windowMinutes})
    `);
    const row = result.rows[0];
    return {
      pair: Number(row?.pair ?? 0),
      account: Number(row?.account ?? 0),
      ip: Number(row?.ip ?? 0),
    };
  }

  private async recordFailure(
    username: string,
    meta: ClientMeta,
    organizationId: string | null,
    userId: string | null,
    reason: string,
    ctx: { policy: AuthPolicy; accountFailures: number; alreadyLocked: boolean },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.insert(loginAttempt).values({
        organizationId,
        usernameAttempted: username,
        userId,
        ip: meta.ip,
        success: false,
        reason,
      });
      if (!userId || !organizationId) return;

      const account = (await loadAccountState(tx, userId))!;
      const { policy, accountFailures } = ctx;
      const reachedThreshold = accountFailures >= policy.lockThreshold;
      // ADR-005 §4: una cuenta ADMIN nunca se bloquea de forma dura.
      const lock = reachedThreshold && !account.isAdmin && !ctx.alreadyLocked;
      const [updated] = await tx
        .update(appUser)
        .set({
          failedLoginCount: accountFailures,
          ...(lock && {
            lockedUntil: sql`now() + make_interval(mins => ${policy.lockMinutes})`,
          }),
        })
        .where(eq(appUser.id, userId))
        .returning({ lockedUntil: appUser.lockedUntil });

      const context = { organizationId, actorUserId: null };
      if (lock) {
        await this.audit.record(
          tx,
          {
            action: 'auth.locked',
            entityType: 'app_user',
            entityId: userId,
            after: { lockedUntil: updated!.lockedUntil, failedLoginCount: accountFailures },
            reason: `${accountFailures} intentos fallidos en ${policy.windowMinutes} minutos`,
          },
          context,
        );
      } else if (account.isAdmin && accountFailures % policy.lockThreshold === 0) {
        await this.audit.record(
          tx,
          {
            action: 'auth.suspicious_attempts',
            entityType: 'app_user',
            entityId: userId,
            after: { failedLoginCount: accountFailures },
            reason: `${accountFailures} intentos fallidos sobre una cuenta ADMIN`,
          },
          context,
        );
      }
    });
  }
}
