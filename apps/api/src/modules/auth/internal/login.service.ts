import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { appUser, type Database, loginAttempt, organization, type Transaction } from '@sisrep/db';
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

// Motivos de login_attempt.
// - PENDING: el intento reservó su turno y todavía se está verificando; cuenta como fallo, así los
//   intentos en paralelo lo ven (ADR-023).
// - THROTTLED: llegó antes de su hora "no antes de"; no se verificó y no cuenta como fallo, para
//   que un atacante no pueda alargar la espera de la cuenta a voluntad.
// - UNLOCKED: lo deja unlock-user; cuenta como acierto, así el retraso empieza de cero.
export const LOGIN_ATTEMPT_REASONS = {
  pending: 'PENDING',
  success: 'SUCCESS',
  badCredentials: 'BAD_CREDENTIALS',
  unknownUser: 'UNKNOWN_USER',
  disabled: 'DISABLED',
  locked: 'LOCKED',
  throttled: 'THROTTLED',
  unlocked: 'UNLOCKED',
} as const;

export interface LoginInput {
  username: string;
  password: string;
  organization?: string | undefined;
}

export const loginFailed = () => new PublicHttpError(401, 'LOGIN_FAILED', LOGIN_FAILED_MESSAGE);

// El intento llegó antes de su hora "no antes de" (ADR-023). El controlador responde 429 con
// Retry-After; se calcula igual exista o no la cuenta, así que no revela cuáles existen.
export class LoginThrottledError extends Error {
  override readonly name = 'LoginThrottledError';
  constructor(readonly retryAfterSeconds: number) {
    super('Intento antes de tiempo');
  }
}

export interface FailureCounters {
  pair: number;
  // Fallos de la cuenta desde IP desconocidas (los que cuentan para su retraso).
  account: number;
  ip: number;
  knownIp: boolean;
  // Milisegundos que faltan para que se acepte el próximo intento (0 si ya se puede).
  retryAfterMs: number;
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
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hasher.hash(randomBytes(32).toString('base64url'));
  }

  async login(input: LoginInput, meta: ClientMeta): Promise<IssuedTokens> {
    const organizationId = await this.resolveOrganization(input.organization);
    const policy = await this.policies.get(organizationId);

    // 1. Reserva del turno: cuenta, decide y registra el intento como PENDING bajo un bloqueo por
    //    cuenta, así dos intentos en paralelo nunca ven el mismo contador.
    const reservation = await this.db.transaction(async (tx) => {
      // La clave se arma en SQL con el mismo lower() que usan los contadores y la búsqueda: si se
      // normalizara en JavaScript, algunos caracteres Unicode darían otra clave y dos variantes del
      // mismo usuario tomarían locks distintos sobre el mismo contador. Se toma igual exista o no
      // la cuenta.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('login:' || coalesce(${organizationId}::text, '-') || ':' || lower(${input.username})))`,
      );
      const counters = await this.failureCounters(
        tx,
        input.username,
        organizationId,
        meta.ip,
        policy,
      );
      if (counters.retryAfterMs > 0) {
        await tx.insert(loginAttempt).values({
          organizationId,
          usernameAttempted: input.username,
          ip: meta.ip,
          success: false,
          reason: LOGIN_ATTEMPT_REASONS.throttled,
        });
        return { throttled: Math.ceil(counters.retryAfterMs / 1000) };
      }
      const [attempt] = await tx
        .insert(loginAttempt)
        .values({
          organizationId,
          usernameAttempted: input.username,
          ip: meta.ip,
          success: false,
          reason: LOGIN_ATTEMPT_REASONS.pending,
        })
        .returning({ id: loginAttempt.id });
      return { attemptId: attempt!.id };
    });
    if ('throttled' in reservation) throw new LoginThrottledError(reservation.throttled);

    // 2. Verificación, fuera de la transacción: siempre se verifica una contraseña, exista o no el
    //    usuario y esté o no bloqueado.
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
    const passwordOk = await this.hasher.verify(
      user?.passwordHash ?? this.dummyHash,
      input.password,
    );
    // locked_until ya no lo pone el login (ADR-023); se respeta si alguien lo fija a mano.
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

    // 3. Cierre del intento reservado.
    if (reason !== LOGIN_ATTEMPT_REASONS.success || !user || !organizationId) {
      await this.db.transaction(async (tx) => {
        await this.closeAttempt(tx, reservation.attemptId, user?.id ?? null, reason, false);
        if (user && organizationId) {
          await this.recordAccountFailure(tx, user.id, organizationId, policy);
        }
      });
      throw loginFailed();
    }

    const newHash = this.hasher.needsRehash(user.passwordHash)
      ? await this.hasher.hash(input.password)
      : null;

    return this.db.transaction(async (tx) => {
      await this.closeAttempt(tx, reservation.attemptId, user.id, reason, true);
      await tx
        .update(appUser)
        .set({
          failedLoginCount: 0,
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

  // Fallos en la ventana posteriores al último acierto de la cuenta (o a su desbloqueo), siempre
  // dentro de la misma organización: un acierto en otra no reinicia el contador. La IP se cuenta
  // para todas las organizaciones. THROTTLED no cuenta como fallo. PENDING sí, siempre: el que está
  // en curso (para que los intentos en paralelo lo vean) y el que quedó viejo porque el proceso cayó
  // entre la reserva y el cierre (más de 30 s sin cerrarse).
  // IP conocida (ADR-023): una con un acierto de la cuenta en los últimos knownIpDays días. El
  // retraso por cuenta cuenta solo fallos desde IP desconocidas y no se aplica a una IP conocida;
  // el par cuenta + IP y el de la IP rigen siempre.
  // La hora "no antes de" de cada contador es su último fallo + el retraso que le corresponde.
  async failureCounters(
    db: Database | Transaction,
    username: string,
    organizationId: string | null,
    ip: string | null,
    policy: AuthPolicy,
  ): Promise<FailureCounters> {
    const { throttled, success } = LOGIN_ATTEMPT_REASONS;
    const result = await db.execute<{
      pair: string;
      account: string;
      ip: string;
      known_ip: boolean;
      pair_last_ms: string | null;
      account_last_ms: string | null;
      ip_last_ms: string | null;
      now_ms: string;
    }>(sql`
      with since as (
        select greatest(
          now() - make_interval(mins => ${policy.windowMinutes}),
          coalesce(
            (select max(occurred_at) from ${loginAttempt}
             where lower(username_attempted) = lower(${username})
               and organization_id is not distinct from ${organizationId}::uuid
               and success),
            '-infinity'::timestamptz
          )
        ) as t
      ),
      known_ips as (
        select distinct ip from ${loginAttempt}
        where success
          and reason = ${success}
          and ip is not null
          and lower(username_attempted) = lower(${username})
          and organization_id is not distinct from ${organizationId}::uuid
          and occurred_at > now() - make_interval(days => ${policy.knownIpDays})
      ),
      failures as (
        select * from ${loginAttempt}
        where not success
          and reason is distinct from ${throttled}
          and occurred_at > now() - make_interval(mins => ${policy.windowMinutes})
      ),
      account as (
        select * from failures
        where lower(username_attempted) = lower(${username})
          and organization_id is not distinct from ${organizationId}::uuid
          and occurred_at > (select t from since)
      ),
      account_unknown as (
        select * from account where ip is null or ip not in (select ip from known_ips)
      )
      select
        (select count(*) from account where ip is not distinct from ${ip}::inet) as pair,
        (select count(*) from account_unknown) as account,
        (select count(*) from failures where ip is not distinct from ${ip}::inet) as ip,
        exists (select 1 from known_ips where ip = ${ip}::inet) as known_ip,
        (select extract(epoch from max(occurred_at)) * 1000 from account
          where ip is not distinct from ${ip}::inet) as pair_last_ms,
        (select extract(epoch from max(occurred_at)) * 1000 from account_unknown) as account_last_ms,
        (select extract(epoch from max(occurred_at)) * 1000 from failures
          where ip is not distinct from ${ip}::inet) as ip_last_ms,
        extract(epoch from now()) * 1000 as now_ms
    `);
    const row = result.rows[0]!;
    const pair = Number(row.pair);
    const account = Number(row.account);
    const ipCount = Number(row.ip);
    const now = Number(row.now_ms);
    const waitFor = (last: string | null, seconds: number) =>
      last === null || seconds === 0 ? 0 : Math.max(0, Number(last) + seconds * 1000 - now);
    const retryAfterMs = Math.max(
      waitFor(
        row.pair_last_ms,
        delaySecondsFor(pair, policy.pairDelayThreshold, policy.maxDelaySeconds),
      ),
      row.known_ip
        ? 0
        : waitFor(
            row.account_last_ms,
            delaySecondsFor(account, policy.accountDelayThreshold, policy.maxAccountDelaySeconds),
          ),
      waitFor(
        row.ip_last_ms,
        delaySecondsFor(ipCount, policy.ipDelayThreshold, policy.maxDelaySeconds),
      ),
    );
    return {
      pair,
      account,
      ip: ipCount,
      knownIp: row.known_ip,
      retryAfterMs,
    };
  }

  private async closeAttempt(
    tx: Transaction,
    attemptId: string,
    userId: string | null,
    reason: string,
    success: boolean,
  ): Promise<void> {
    await tx
      .update(loginAttempt)
      .set({ userId, reason, success })
      .where(eq(loginAttempt.id, attemptId));
  }

  // Sin bloqueo duro (ADR-023): la cuenta solo acumula el contador y, cada alertThreshold fallos,
  // deja auth.suspicious_attempts para que alguien lo revise. Vale para cualquier cuenta.
  // Sin bloqueo duro (ADR-023). failed_login_count es monótono: suma uno por fallo y solo vuelve a
  // cero con un acierto (o unlock-user), sin ventana. La alerta auth.suspicious_attempts sale cada
  // alertThreshold fallos de ese contador, así un ataque lento (pocos fallos por ventana) también la
  // dispara. Vale para cualquier cuenta.
  private async recordAccountFailure(
    tx: Transaction,
    userId: string,
    organizationId: string,
    policy: AuthPolicy,
  ): Promise<void> {
    const [updated] = await tx
      .update(appUser)
      .set({ failedLoginCount: sql`${appUser.failedLoginCount} + 1` })
      .where(eq(appUser.id, userId))
      .returning({ failedLoginCount: appUser.failedLoginCount });
    const failures = updated!.failedLoginCount;
    if (failures % policy.alertThreshold === 0) {
      const account = (await loadAccountState(tx, userId))!;
      await this.audit.record(
        tx,
        {
          action: 'auth.suspicious_attempts',
          entityType: 'app_user',
          entityId: userId,
          after: { failedLoginCount: failures },
          reason: `${failures} intentos fallidos desde el último acierto${account.isAdmin ? ' sobre una cuenta ADMIN' : ''}`,
        },
        { organizationId, actorUserId: null },
      );
    }
  }
}
