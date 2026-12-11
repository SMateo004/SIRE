import { Inject, Injectable } from '@nestjs/common';
import { appUser, type Database, loginAttempt, platformAdmin, type Transaction } from '@sisrep/db';
import { LOGIN_FAILED_MESSAGE, LOGIN_THROTTLED_MESSAGE } from '@sisrep/shared';
import { eq, type SQL, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { loadAccountState } from './account-state.js';
import { type AuthPolicy, delaySecondsFor } from './auth-policy.js';

// Motivos de login_attempt.
// - PENDING: el intento reservó su turno y todavía se está verificando; cuenta como fallo, así los
//   intentos en paralelo lo ven (ADR-023).
// - THROTTLED: llegó antes de su hora "no antes de"; no se verificó y no cuenta como fallo, para
//   que un atacante no pueda alargar la espera de la cuenta a voluntad.
// - CONFIRMED: la contraseña actual se confirmó dentro de una sesión (cambio o reset, ADR-024).
//   Cuenta como acierto pero no hace conocida la IP: eso solo lo hace un login (SUCCESS).
// - TEMP_EXPIRED: la contraseña temporal era correcta pero venció (ADR-024 §3). Cuenta como fallo.
// - UNLOCKED: lo deja unlock-user; cuenta como acierto, así el retraso empieza de cero.
// - PARTIAL: contraseña correcta de una cuenta que todavía no terminó de entrar (pendiente de cambio
//   de contraseña, o de verificar o enrolar el 2FA). No es fallo, pero tampoco acierto: no reinicia
//   el contador ni hace conocida la IP (R-04). Eso lo hace recién el login completo, que deja su
//   propia fila SUCCESS.
export const LOGIN_ATTEMPT_REASONS = {
  pending: 'PENDING',
  success: 'SUCCESS',
  partial: 'PARTIAL',
  confirmed: 'CONFIRMED',
  badCredentials: 'BAD_CREDENTIALS',
  unknownUser: 'UNKNOWN_USER',
  disabled: 'DISABLED',
  tempExpired: 'TEMP_EXPIRED',
  throttled: 'THROTTLED',
  unlocked: 'UNLOCKED',
} as const;

export const loginFailed = () => new PublicHttpError(401, 'LOGIN_FAILED', LOGIN_FAILED_MESSAGE);

// El intento llegó antes de su hora "no antes de" (ADR-023). Responde 429 con Retry-After (el filtro
// de errores pone la cabecera); se calcula igual exista o no la cuenta, así que no revela cuáles
// existen.
export class LoginThrottledError extends PublicHttpError {
  constructor(readonly retryAfterSeconds: number) {
    super(429, 'LOGIN_THROTTLED', LOGIN_THROTTLED_MESSAGE);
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

export interface AttemptKey {
  organizationId: string | null;
  username: string;
  ip: string | null;
}

// Reloj de ADR-023: por defecto, el de la base (now()), el mismo que fija occurred_at. Los tests de
// integración lo detienen y lo avanzan a mano, así las esperas de 1 s no dependen de lo que tarde la
// máquina ni hace falta esperar de verdad.
@Injectable()
export class AttemptClock {
  now(): SQL {
    return sql`now()`;
  }
}

// "no antes de" de ADR-023. Lo usan el login, el cambio de contraseña y el reset por el admin.
@Injectable()
export class CredentialAttempts {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly clock: AttemptClock,
  ) {}

  // Reserva del turno: cuenta, decide y registra el intento como PENDING bajo un bloqueo por cuenta,
  // así dos intentos en paralelo nunca ven el mismo contador. Lanza LoginThrottledError si el intento
  // llega antes de tiempo. Devuelve el id del intento, que se cierra con close().
  async reserve(key: AttemptKey, policy: AuthPolicy): Promise<string> {
    const reservation = await this.db.transaction(async (tx) => {
      // La clave se arma en SQL con el mismo lower() que usan los contadores y la búsqueda: si se
      // normalizara en JavaScript, algunos caracteres Unicode darían otra clave y dos variantes del
      // mismo usuario tomarían locks distintos sobre el mismo contador. Se toma igual exista o no
      // la cuenta.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('login:' || coalesce(${key.organizationId}::text, '-') || ':' || lower(${key.username})))`,
      );
      const counters = await this.failureCounters(tx, key, policy);
      if (counters.retryAfterMs > 0) {
        await tx.insert(loginAttempt).values({
          organizationId: key.organizationId,
          usernameAttempted: key.username,
          ip: key.ip,
          success: false,
          reason: LOGIN_ATTEMPT_REASONS.throttled,
          occurredAt: this.clock.now(),
        });
        return { throttled: Math.ceil(counters.retryAfterMs / 1000) };
      }
      const [attempt] = await tx
        .insert(loginAttempt)
        .values({
          organizationId: key.organizationId,
          usernameAttempted: key.username,
          ip: key.ip,
          success: false,
          reason: LOGIN_ATTEMPT_REASONS.pending,
          occurredAt: this.clock.now(),
        })
        .returning({ id: loginAttempt.id });
      return { attemptId: attempt!.id };
    });
    if ('throttled' in reservation) throw new LoginThrottledError(reservation.throttled);
    return reservation.attemptId;
  }

  async close(
    tx: Database | Transaction,
    attemptId: string,
    userId: string | null,
    reason: string,
    success: boolean,
  ): Promise<void> {
    await tx
      .update(loginAttempt)
      .set({ userId, reason: success ? this.unlessPlatformName(reason) : reason, success })
      .where(eq(loginAttempt.id, attemptId));
  }

  // Login completo: recién aquí se reinicia el contador de contraseña y la IP queda conocida. Lo
  // llaman el cambio de contraseña sin 2FA pendiente y el 2FA correcto de una sesión parcial (R-04).
  async recordFullLogin(
    tx: Transaction,
    account: { id: string; organizationId: string; username: string },
    ip: string | null,
  ): Promise<void> {
    await tx.insert(loginAttempt).values({
      organizationId: account.organizationId,
      usernameAttempted: account.username,
      userId: account.id,
      ip,
      success: true,
      reason: await this.reasonOfFullLogin(tx, account.username),
      occurredAt: this.clock.now(),
    });
    await tx
      .update(appUser)
      .set({ failedLoginCount: 0, lastLoginAt: sql`now()` })
      .where(eq(appUser.id, account.id));
  }

  // ADR-039: un admin de plataforma y un usuario de tienda pueden llamarse igual y entran por la
  // misma puerta, sin código. Un acierto de tienda con ese nombre no reinicia los contadores (queda
  // como parcial): si no, quien tenga esa cuenta podría borrar la espera del admin de plataforma.
  private unlessPlatformName(reason: string): SQL {
    return sql`case when exists (
      select 1 from ${platformAdmin}
      where lower(${platformAdmin.username}) = lower(login_attempt.username_attempted)
    ) then ${LOGIN_ATTEMPT_REASONS.partial} else ${reason} end`;
  }

  private async reasonOfFullLogin(tx: Transaction, username: string): Promise<string> {
    const [taken] = await tx
      .select({ id: platformAdmin.id })
      .from(platformAdmin)
      .where(sql`lower(${platformAdmin.username}) = lower(${username})`);
    return taken ? LOGIN_ATTEMPT_REASONS.partial : LOGIN_ATTEMPT_REASONS.success;
  }

  // Cierra el intento como fallo y suma al contador de la cuenta, en una transacción.
  async fail(
    attemptId: string,
    reason: string,
    account: { id: string; organizationId: string } | null,
    policy: AuthPolicy,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.close(tx, attemptId, account?.id ?? null, reason, false);
      if (account) await this.recordAccountFailure(tx, account.id, account.organizationId, policy);
    });
  }

  // Sin bloqueo duro (ADR-023). failed_login_count es monótono: suma uno por fallo y solo vuelve a
  // cero con un acierto (o unlock-user), sin ventana. La alerta auth.suspicious_attempts sale cada
  // alertThreshold fallos de ese contador, así un ataque lento (pocos fallos por ventana) también la
  // dispara. Vale para cualquier cuenta.
  async recordAccountFailure(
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

  // Fallos en la ventana posteriores al último acierto de la cuenta (o a su desbloqueo), siempre
  // dentro de la misma organización: un acierto en otra no reinicia el contador. La IP se cuenta
  // para todas las organizaciones. THROTTLED no cuenta como fallo. PENDING sí, siempre: el que está
  // en curso (para que los intentos en paralelo lo vean) y el que quedó viejo porque el proceso cayó
  // entre la reserva y el cierre (más de 30 s sin cerrarse).
  // IP conocida (ADR-023): una con un acierto SUCCESS de la cuenta en los últimos knownIpDays días.
  // El retraso por cuenta cuenta solo fallos desde IP desconocidas y no se aplica a una IP
  // conocida; el par cuenta + IP y el de la IP rigen siempre.
  // La hora "no antes de" de cada contador es su último fallo + el retraso que le corresponde.
  async failureCounters(
    db: Database | Transaction,
    key: AttemptKey,
    policy: AuthPolicy,
  ): Promise<FailureCounters> {
    const { username, organizationId, ip } = key;
    const { throttled, success, partial } = LOGIN_ATTEMPT_REASONS;
    const now = this.clock.now();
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
          ${now} - make_interval(mins => ${policy.windowMinutes}),
          coalesce(
            (select max(occurred_at) from ${loginAttempt}
             where lower(username_attempted) = lower(${username})
               and organization_id is not distinct from ${organizationId}::uuid
               and success
               and reason is distinct from ${partial}),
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
          and occurred_at > ${now} - make_interval(days => ${policy.knownIpDays})
      ),
      failures as (
        select * from ${loginAttempt}
        where not success
          and reason is distinct from ${throttled}
          and reason is distinct from ${partial}
          and occurred_at > ${now} - make_interval(mins => ${policy.windowMinutes})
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
        extract(epoch from ${now}) * 1000 as now_ms
    `);
    const row = result.rows[0]!;
    const pair = Number(row.pair);
    const account = Number(row.account);
    const ipCount = Number(row.ip);
    const nowMs = Number(row.now_ms);
    const waitFor = (last: string | null, seconds: number) =>
      last === null || seconds === 0 ? 0 : Math.max(0, Number(last) + seconds * 1000 - nowMs);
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
    return { pair, account, ip: ipCount, knownIp: row.known_ip, retryAfterMs };
  }
}
