import { Inject, Injectable } from '@nestjs/common';
import { authSession, type Database, mfaAttempt, type Transaction } from '@sisrep/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { LOGGER } from '../../../infra/logging/index.js';
import type { AccountState } from './account-state.js';
import { type AuthPolicy, mfaDelaySecondsFor } from './auth-policy.js';
import { AttemptClock, LoginThrottledError } from './credential-attempts.js';

// Contador del 2FA (R-04, nota de estado de ADR-023). Va aparte del de contraseña, por usuario, y
// también vale para ADMIN:
// - "no antes de" exponencial: desde mfaDelayThreshold fallos, 1, 2, 4… s, con tope de 60 s; con
//   20 fallos acumulados, 15 min; con 50, 1 h (mfaDelaySecondsFor);
// - solo un 2FA correcto (SUCCESS) o unlock-user (UNLOCKED) lo reinician; un login por contraseña
//   no lo toca, así entrar de nuevo no da intentos nuevos;
// - sin ventana: los fallos se acumulan hasta el reinicio;
// - PENDING cuenta como fallo (los intentos en paralelo lo ven); THROTTLED no.
// Además, una sesión parcial (mfa_verify o mfa_enroll) admite a lo sumo MFA_SESSION_MAX_FAILURES
// códigos incorrectos: al llegar ahí se revoca y hay que volver a entrar con la contraseña.
export const MFA_ATTEMPT_REASONS = {
  pending: 'PENDING',
  success: 'SUCCESS',
  failed: 'FAILED',
  throttled: 'THROTTLED',
  unlocked: 'UNLOCKED',
} as const;

export type MfaPurpose = 'LOGIN' | 'ENROLL' | 'STEP_UP' | 'REGENERATE';
export type MfaKind = 'TOTP' | 'RECOVERY_CODE';

// Límite absoluto, no configurable.
export const MFA_SESSION_MAX_FAILURES = 5;
export const MFA_SESSION_REVOKED_REASON = 'MFA_ATTEMPTS';

export const mfaFailed = () =>
  new PublicHttpError(401, 'MFA_FAILED', 'Código incorrecto o vencido.');
export const mfaAttemptsExceeded = () =>
  new PublicHttpError(
    401,
    'MFA_ATTEMPTS_EXCEEDED',
    'Demasiados códigos incorrectos. Vuelve a iniciar sesión.',
  );

export interface MfaAttemptContext {
  account: AccountState;
  sessionId: string;
  // true si la sesión todavía no es full (mfa_verify o mfa_enroll).
  partial: boolean;
  ip: string | null;
  purpose: MfaPurpose;
  kind: MfaKind;
}

@Injectable()
export class MfaAttempts {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly clock: AttemptClock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  // Reserva del turno bajo un lock por usuario: cuenta, decide y deja el intento PENDING. Lanza 429
  // si llega antes de tiempo y 401 MFA_ATTEMPTS_EXCEEDED si la sesión parcial ya agotó sus códigos.
  async reserve(ctx: MfaAttemptContext, policy: AuthPolicy): Promise<string> {
    const outcome = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('mfa:' || ${ctx.account.id}))`);
      if (
        ctx.partial &&
        (await this.sessionFailures(tx, ctx.sessionId)) >= MFA_SESSION_MAX_FAILURES
      ) {
        await this.revokeSession(tx, ctx.sessionId);
        return { exceeded: true as const };
      }
      const { failures, lastMs, nowMs } = await this.counter(tx, ctx.account.id);
      const delay = mfaDelaySecondsFor(failures, policy);
      const retryAfterMs =
        lastMs === null || delay === 0 ? 0 : Math.max(0, lastMs + delay * 1000 - nowMs);
      const reason = retryAfterMs > 0 ? MFA_ATTEMPT_REASONS.throttled : MFA_ATTEMPT_REASONS.pending;
      const [attempt] = await tx
        .insert(mfaAttempt)
        .values({
          organizationId: ctx.account.organizationId,
          userId: ctx.account.id,
          sessionId: ctx.sessionId,
          ip: ctx.ip,
          purpose: ctx.purpose,
          kind: ctx.kind,
          success: false,
          reason,
          occurredAt: this.clock.now(),
        })
        .returning({ id: mfaAttempt.id });
      return retryAfterMs > 0
        ? { throttled: Math.ceil(retryAfterMs / 1000) }
        : { attemptId: attempt!.id };
    });
    if ('exceeded' in outcome) throw mfaAttemptsExceeded();
    if ('throttled' in outcome) throw new LoginThrottledError(outcome.throttled);
    return outcome.attemptId;
  }

  // 2FA correcto: reinicia el contador del usuario.
  async succeed(tx: Transaction, attemptId: string): Promise<void> {
    await tx
      .update(mfaAttempt)
      .set({ success: true, reason: MFA_ATTEMPT_REASONS.success })
      .where(eq(mfaAttempt.id, attemptId));
  }

  // Fallo: cierra el intento, deja auth.mfa_failed (y la alerta cada mfaAlertThreshold fallos sin
  // reinicio) y, si la sesión parcial llegó al límite, la revoca. Siempre lanza.
  async fail(attemptId: string, ctx: MfaAttemptContext, policy: AuthPolicy): Promise<never> {
    const outcome = await this.db.transaction(async (tx) => {
      await tx
        .update(mfaAttempt)
        .set({ reason: MFA_ATTEMPT_REASONS.failed })
        .where(eq(mfaAttempt.id, attemptId));
      const { failures } = await this.counter(tx, ctx.account.id);
      const sessionRevoked =
        ctx.partial && (await this.sessionFailures(tx, ctx.sessionId)) >= MFA_SESSION_MAX_FAILURES;
      if (sessionRevoked) await this.revokeSession(tx, ctx.sessionId);
      const context = { organizationId: ctx.account.organizationId, actorUserId: ctx.account.id };
      await this.audit.record(
        tx,
        {
          action: 'auth.mfa_failed',
          entityType: 'user_mfa',
          entityId: ctx.account.id,
          after: { failedCount: failures, purpose: ctx.purpose, kind: ctx.kind, sessionRevoked },
        },
        context,
      );
      if (failures % policy.mfaAlertThreshold === 0) {
        await this.audit.record(
          tx,
          {
            action: 'auth.mfa_suspicious_attempts',
            entityType: 'user_mfa',
            entityId: ctx.account.id,
            after: { failedCount: failures },
            reason: `${failures} códigos del 2FA incorrectos desde el último acierto${ctx.account.isAdmin ? ' sobre una cuenta ADMIN' : ''}`,
          },
          context,
        );
      }
      return { sessionRevoked, failures };
    });
    // Desde el umbral de alerta, cada fallo acumulado va también al log de errores, para que el
    // monitoreo lo notifique (HITO 7). Sin usuario, IP ni código: solo ids y el conteo.
    if (outcome.failures >= policy.mfaAlertThreshold) {
      this.logger.error(
        {
          event: 'auth.mfa_failures_accumulated',
          userId: ctx.account.id,
          organizationId: ctx.account.organizationId,
          admin: ctx.account.isAdmin,
          failedCount: outcome.failures,
          retryAfterSeconds: mfaDelaySecondsFor(outcome.failures, policy),
        },
        'Fallos del 2FA acumulados sobre el umbral de alerta',
      );
    }
    throw outcome.sessionRevoked ? mfaAttemptsExceeded() : mfaFailed();
  }

  // Fallos del usuario desde su último acierto o desbloqueo, y la hora del último.
  private async counter(db: Database | Transaction, userId: string) {
    const { success, throttled } = MFA_ATTEMPT_REASONS;
    const now = this.clock.now();
    const result = await db.execute<{ n: string; last_ms: string | null; now_ms: string }>(sql`
      with since as (
        select coalesce(max(occurred_at), '-infinity'::timestamptz) as t
        from ${mfaAttempt} where user_id = ${userId} and success
      )
      select count(*) as n,
        extract(epoch from max(occurred_at)) * 1000 as last_ms,
        extract(epoch from ${now}) * 1000 as now_ms
      from ${mfaAttempt}
      where user_id = ${userId}
        and not success
        and reason is distinct from ${throttled}
        and reason is distinct from ${success}
        and occurred_at > (select t from since)
    `);
    const row = result.rows[0]!;
    return {
      failures: Number(row.n),
      lastMs: row.last_ms === null ? null : Number(row.last_ms),
      nowMs: Number(row.now_ms),
    };
  }

  // Códigos verificados y fallidos (o en curso) en una sesión.
  private async sessionFailures(tx: Transaction, sessionId: string): Promise<number> {
    const result = await tx.execute<{ n: string }>(sql`
      select count(*) as n from ${mfaAttempt}
      where session_id = ${sessionId}
        and reason in (${MFA_ATTEMPT_REASONS.failed}, ${MFA_ATTEMPT_REASONS.pending})
    `);
    return Number(result.rows[0]!.n);
  }

  private async revokeSession(tx: Transaction, sessionId: string): Promise<void> {
    await tx
      .update(authSession)
      .set({ revokedAt: sql`now()`, revokedReason: MFA_SESSION_REVOKED_REASON })
      .where(and(eq(authSession.id, sessionId), isNull(authSession.revokedAt)));
  }
}
