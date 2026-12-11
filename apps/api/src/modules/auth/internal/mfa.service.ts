import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import {
  authSession,
  type Database,
  type Transaction,
  userMfa,
  userMfaRecoveryCode,
} from '@sisrep/db';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { Logger } from 'pino';
import { AuditService, type AuditEventInput } from '../../../infra/audit/index.js';
import { APP_CONFIG, type AppConfig, type KeyRingConfig } from '../../../infra/config/index.js';
import {
  generateTemporaryPassword,
  generateTotpSecret,
  type KeyRing,
  keyedHash,
  openSecret,
  otpauthUri,
  sealSecret,
  verifyTotp,
} from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { LOGGER } from '../../../infra/logging/index.js';
import { PermissionService } from '../../access/index.js';
import { type AccountState, loadAccountState } from './account-state.js';
import { AuthPolicyService } from './auth-policy.js';
import type { RequestAuth } from './auth.guard.js';
import { CredentialAttempts } from './credential-attempts.js';
import { stepUpRequired } from './step-up.js';
import { MfaAttempts, type MfaKind, type MfaPurpose, resetMfaCounters } from './mfa-attempts.js';
import { type ClientMeta, type IssuedTokens, SessionService } from './session.service.js';

// ADR-025 §1: 10 códigos de 16 caracteres del alfabeto de ADR-019 (~93 bits), en grupos de 4.
export const RECOVERY_CODE_COUNT = 10;
// ADR-031: máximo fijo. No usa stepUpMinutes, que la organización puede subir hasta 60.
const ENROLL_PASSWORD_MAX_AGE_MINUTES = 5;
const RECOVERY_CODE_LENGTH = 16;

export function formatRecoveryCode(raw: string): string {
  return raw.match(/.{4}/g)!.join('-');
}
// Guiones y espacios se ignoran al verificar.
export function normalizeRecoveryCode(input: string): string {
  return input.replace(/[\s-]/g, '');
}

export { mfaAttemptsExceeded, mfaFailed } from './mfa-attempts.js';
export const mfaAlreadyConfirmed = () =>
  new PublicHttpError(403, 'MFA_ALREADY_CONFIRMED', 'El 2FA ya está activo en esta cuenta.');
export const reauthRequired = () =>
  new PublicHttpError(403, 'REAUTH_REQUIRED', 'Confirma tu contraseña para continuar.');
export const enrollSessionRequired = () =>
  new PublicHttpError(
    403,
    'ENROLL_SESSION_REQUIRED',
    'El 2FA se activa desde la sesión en la que cambiaste tu contraseña temporal.',
  );
export { stepUpRequired };

// Llaves del 2FA. Sin llave configurada, solo en development o test, se genera una efímera.
@Injectable()
export class MfaKeys implements OnModuleInit {
  encryption!: KeyRing;
  recoveryHmac!: KeyRing;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    this.encryption = this.ring(this.config.mfa.encryption, 'MFA_ENCRYPTION_KEY');
    this.recoveryHmac = this.ring(this.config.mfa.recoveryHmac, 'MFA_RECOVERY_HMAC_KEY');
  }

  private ring(configured: KeyRingConfig | null, name: string): KeyRing {
    if (configured) return configured;
    if (!this.config.auth.allowEphemeralKey) {
      throw new Error(`Falta ${name}: la llave efímera es solo para development o test`);
    }
    const id = `ephemeral-${randomBytes(4).toString('hex')}`;
    this.logger.warn({ kid: id }, `Sin ${name}: llave efímera de desarrollo`);
    return { current: { id, key: randomBytes(32) } };
  }
}

@Injectable()
export class MfaService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly keys: MfaKeys,
    private readonly policies: AuthPolicyService,
    private readonly attempts: CredentialAttempts,
    private readonly mfaAttempts: MfaAttempts,
    private readonly sessions: SessionService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
  ) {}

  // ADR-020 §4: crea (o reemplaza, si todavía no se confirmó) el secreto y devuelve la URI otpauth.
  async startEnrollment(auth: RequestAuth): Promise<{ otpauthUri: string }> {
    const account = auth.account;
    if (account.mfaConfirmed) throw mfaAlreadyConfirmed();
    if (account.isAdmin) await this.requireTemporaryPasswordSession(auth);
    else await this.requireRecentPassword(auth);
    const secret = generateTotpSecret();
    const sealed = sealSecret(this.keys.encryption, secret);
    // Un 2FA confirmado no se reemplaza por esta vía (403): solo con mfa-reset o reset-mfa. La
    // condición va en el mismo upsert, así una confirmación simultánea no se pisa.
    const [written] = await this.db
      .insert(userMfa)
      .values({ userId: account.id, totpSecretEncrypted: sealed, enrollSessionId: auth.sessionId })
      .onConflictDoUpdate({
        target: userMfa.userId,
        set: {
          totpSecretEncrypted: sealed,
          enrollSessionId: auth.sessionId,
          lastUsedStep: null,
          confirmedAt: null,
        },
        setWhere: isNull(userMfa.confirmedAt),
      })
      .returning({ userId: userMfa.userId });
    if (!written) throw mfaAlreadyConfirmed();
    // Con el código de la tienda en el emisor: quien tiene cuentas en varias las distingue.
    const issuer = `SIS REP (${account.organizationSlug})`;
    return { otpauthUri: otpauthUri(secret, account.username, issuer) };
  }

  // Confirma el enrolamiento con un TOTP válido: fija confirmed_at, entrega los códigos de
  // recuperación (una sola vez) y la sesión queda verificada (alcance full).
  async confirmEnrollment(
    auth: RequestAuth,
    code: string,
    meta: ClientMeta,
  ): Promise<{ tokens: IssuedTokens; recoveryCodes: string[] }> {
    const account = auth.account;
    if (account.mfaConfirmed) throw mfaAlreadyConfirmed();
    if (account.isAdmin) await this.requireTemporaryPasswordSession(auth);
    const attempt = await this.reserve(auth, meta, 'ENROLL', 'TOTP');
    const [row] = await this.db.select().from(userMfa).where(eq(userMfa.userId, account.id));
    // ADR-031: solo vale el secreto que emitió el enroll de esta misma sesión.
    const issued = row && !row.confirmedAt && row.enrollSessionId === auth.sessionId ? row : null;
    const step = issued
      ? verifyTotp(
          openSecret(this.keys.encryption, issued.totpSecretEncrypted),
          code,
          Date.now(),
          null,
        )
      : null;
    if (issued === null || step === null) return this.failAndThrow(attempt);

    const enrolled = await this.db.transaction(async (tx) => {
      // Condicional al secreto verificado: otro enroll pudo reemplazarlo después de leerlo.
      const [confirmed] = await tx
        .update(userMfa)
        .set({ confirmedAt: sql`now()`, lastUsedStep: BigInt(step) })
        .where(
          and(
            eq(userMfa.userId, account.id),
            isNull(userMfa.confirmedAt),
            eq(userMfa.totpSecretEncrypted, issued.totpSecretEncrypted),
          ),
        )
        .returning({ userId: userMfa.userId });
      if (!confirmed) return null;
      await this.succeed(tx, attempt);
      const recoveryCodes = await this.replaceRecoveryCodes(tx, account.id);
      await this.markSessionVerified(tx, auth.sessionId);
      await this.record(tx, account, {
        action: 'mfa.enrolled',
        entityType: 'user_mfa',
        entityId: account.id,
        after: { confirmedAt: new Date() },
      });
      const fresh = (await loadAccountState(tx, account.id))!;
      const tokens = await this.sessions.accessToken(fresh, auth.sessionId, auth.branchId, true);
      return { tokens, recoveryCodes };
    });
    return enrolled ?? this.failAndThrow(attempt);
  }

  // Desafío del login (alcance mfa_verify): un TOTP o un código de recuperación, cada uno con su
  // contador (R-04). Con éxito, la sesión queda verificada y el login con TOTP vale como paso reciente.
  async verify(
    auth: RequestAuth,
    input: { code?: string | undefined; recoveryCode?: string | undefined },
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const account = auth.account;
    const attempt = await this.reserve(
      auth,
      meta,
      'LOGIN',
      input.recoveryCode ? 'RECOVERY_CODE' : 'TOTP',
    );
    const ok = input.recoveryCode
      ? await this.consumeRecoveryCode(account.id, input.recoveryCode)
      : await this.consumeTotp(account.id, input.code ?? '');
    if (!ok) return this.failAndThrow(attempt);

    return this.db.transaction(async (tx) => {
      await this.succeed(tx, attempt);
      // Un código de recuperación no es un TOTP: no cuenta como paso reciente (ADR-025 §2).
      await this.markSessionVerified(tx, auth.sessionId, !input.recoveryCode);
      return this.sessions.accessToken(account, auth.sessionId, auth.branchId, true);
    });
  }

  // POST /auth/mfa/step-up: un TOTP vigente renueva el paso reciente de la sesión.
  async stepUp(auth: RequestAuth, code: string, meta: ClientMeta): Promise<void> {
    const attempt = await this.reserve(auth, meta, 'STEP_UP', 'TOTP');
    if (!(await this.consumeTotp(auth.account.id, code))) return this.failAndThrow(attempt);
    await this.db.transaction(async (tx) => {
      await this.succeed(tx, attempt);
      await this.markSessionVerified(tx, auth.sessionId);
    });
  }

  // Regenerar los códigos invalida los anteriores; exige un TOTP vigente (ADR-020 §5).
  async regenerateRecoveryCodes(
    auth: RequestAuth,
    code: string,
    meta: ClientMeta,
  ): Promise<string[]> {
    const attempt = await this.reserve(auth, meta, 'REGENERATE', 'TOTP');
    if (!(await this.consumeTotp(auth.account.id, code))) return this.failAndThrow(attempt);
    return this.db.transaction(async (tx) => {
      await this.succeed(tx, attempt);
      const codes = await this.replaceRecoveryCodes(tx, auth.account.id);
      await this.record(tx, auth.account, {
        action: 'mfa.recovery_codes_regenerated',
        entityType: 'user_mfa',
        entityId: auth.account.id,
      });
      return codes;
    });
  }

  // ADR-025 §2: paso reciente. En el MVP, además, solo ADMIN (el 2FA es obligatorio solo para ADMIN).
  async requireStepUp(auth: RequestAuth): Promise<void> {
    // El soporte entró con el 2FA de plataforma (ADR-039).
    if (auth.account.isSupport) return;
    if (!auth.account.isAdmin) throw new ForbiddenException();
    const policy = await this.policies.get(auth.account.organizationId);
    // Con el reloj de la base, el mismo que fijó mfa_verified_at.
    const [recent] = await this.db
      .select({ id: authSession.id })
      .from(authSession)
      .where(
        and(
          eq(authSession.id, auth.sessionId),
          sql`${authSession.mfaVerifiedAt} > now() - make_interval(mins => ${policy.stepUpMinutes})`,
        ),
      );
    if (!recent) throw stepUpRequired();
  }

  // ADR-031, opción C: un ADMIN sin 2FA solo enrola desde la sesión que cambió su contraseña
  // temporal. Conocer la contraseña actual no alcanza, y eso es lo que cierra R-02.
  private async requireTemporaryPasswordSession(auth: RequestAuth): Promise<void> {
    const [session] = await this.db
      .select({ id: authSession.id })
      .from(authSession)
      .where(
        and(eq(authSession.id, auth.sessionId), isNotNull(authSession.temporaryPasswordChangedAt)),
      );
    if (!session) throw enrollSessionRequired();
  }

  // ADR-031: iniciar el enrolamiento exige la contraseña verificada en esta sesión hace poco. Solo
  // la contraseña: un TOTP no vale, y sin esto una sesión robada dejaría fuera a su dueño.
  private async requireRecentPassword(auth: RequestAuth): Promise<void> {
    const [recent] = await this.db
      .select({ id: authSession.id })
      .from(authSession)
      .where(
        and(
          eq(authSession.id, auth.sessionId),
          sql`${authSession.passwordVerifiedAt} > now() - make_interval(mins => ${ENROLL_PASSWORD_MAX_AGE_MINUTES})`,
        ),
      );
    if (!recent) throw reauthRequired();
  }

  // POST /users/:id/mfa-reset (ADR-020 §7): borra el 2FA del objetivo, revoca sus sesiones y lo deja
  // obligado a enrolar de nuevo.
  async resetForUser(auth: RequestAuth, targetId: string): Promise<void> {
    const actor = auth.account;
    if (!(await this.permissions.has(actor, 'usuario.gestionar'))) throw new ForbiddenException();
    await this.requireStepUp(auth);
    const target = await loadAccountState(this.db, targetId).catch(() => null);
    if (!target || target.organizationId !== actor.organizationId || target.isSupport) {
      throw new NotFoundException();
    }
    if (target.id === actor.id) {
      throw new ConflictException('Tu propio 2FA se recupera con un código de recuperación.');
    }
    await this.db.transaction((tx) =>
      clearMfa(tx, target, (event) =>
        this.audit.record(tx, event, {
          organizationId: actor.organizationId,
          actorUserId: actor.id,
        }),
      ),
    );
  }

  // Todo código del 2FA pasa por el contador de su tipo (R-04), no por el de contraseña.
  private async reserve(
    auth: RequestAuth,
    meta: ClientMeta,
    purpose: MfaPurpose,
    kind: MfaKind,
  ): Promise<MfaAttempt> {
    const ctx = {
      account: auth.account,
      sessionId: auth.sessionId,
      partial: auth.scope !== 'full',
      ip: meta.ip,
      purpose,
      kind,
    };
    const policy = await this.policies.get(auth.account.organizationId);
    return { ctx, id: await this.mfaAttempts.reserve(ctx, policy) };
  }

  private async failAndThrow(attempt: MfaAttempt): Promise<never> {
    const policy = await this.policies.get(attempt.ctx.account.organizationId);
    return this.mfaAttempts.fail(attempt.id, attempt.ctx, policy);
  }

  // 2FA correcto: reinicia los dos contadores del 2FA. Si completa una sesión parcial, es el login completo
  // (R-04): reinicia el contador de contraseña y la IP queda conocida.
  private async succeed(tx: Transaction, attempt: MfaAttempt): Promise<void> {
    await this.mfaAttempts.succeed(tx, attempt.id);
    if (attempt.ctx.partial) {
      await this.attempts.recordFullLogin(tx, attempt.ctx.account, attempt.ctx.ip);
    }
  }

  // TOTP con su protección contra reutilización: el UPDATE condicional al paso deja pasar a uno
  // solo de dos usos simultáneos del mismo código.
  private async consumeTotp(userId: string, code: string): Promise<boolean> {
    const [row] = await this.db.select().from(userMfa).where(eq(userMfa.userId, userId));
    if (!row?.confirmedAt) return false;
    const lastUsed = row.lastUsedStep === null ? null : Number(row.lastUsedStep);
    const step = verifyTotp(
      openSecret(this.keys.encryption, row.totpSecretEncrypted),
      code,
      Date.now(),
      lastUsed,
    );
    if (step === null) return false;
    const [claimed] = await this.db
      .update(userMfa)
      .set({ lastUsedStep: BigInt(step) })
      .where(
        and(
          eq(userMfa.userId, userId),
          or(isNull(userMfa.lastUsedStep), sql`${userMfa.lastUsedStep} < ${step}`),
        ),
      )
      .returning({ userId: userMfa.userId });
    return claimed !== undefined;
  }

  // ADR-025 §1: HMAC con la llave actual y la anterior, búsqueda acotada por user_id, un solo uso.
  private async consumeRecoveryCode(userId: string, input: string): Promise<boolean> {
    const code = normalizeRecoveryCode(input);
    const ring = this.keys.recoveryHmac;
    const candidates = [ring.current, ...(ring.previous ? [ring.previous] : [])].map((k) =>
      keyedHash(k.key, code).toString('hex'),
    );
    const [claimed] = await this.db
      .update(userMfaRecoveryCode)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(userMfaRecoveryCode.userId, userId),
          inArray(userMfaRecoveryCode.codeHash, candidates),
          isNull(userMfaRecoveryCode.usedAt),
        ),
      )
      .returning({ id: userMfaRecoveryCode.id });
    return claimed !== undefined;
  }

  private async replaceRecoveryCodes(tx: Transaction, userId: string): Promise<string[]> {
    await tx.delete(userMfaRecoveryCode).where(eq(userMfaRecoveryCode.userId, userId));
    const { id, key } = this.keys.recoveryHmac.current;
    const raw = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
      generateTemporaryPassword(RECOVERY_CODE_LENGTH),
    );
    await tx
      .insert(userMfaRecoveryCode)
      .values(
        raw.map((code) => ({ userId, keyId: id, codeHash: keyedHash(key, code).toString('hex') })),
      );
    return raw.map(formatRecoveryCode);
  }

  private async markSessionVerified(tx: Transaction, sessionId: string, recent = true) {
    await tx
      .update(authSession)
      .set({
        mfaVerifiedAt: recent
          ? sql`now()`
          : sql`coalesce(${authSession.mfaVerifiedAt}, now() - interval '1 day')`,
      })
      .where(eq(authSession.id, sessionId));
  }

  private record(tx: Transaction, account: AccountState, event: AuditEventInput) {
    return this.audit.record(tx, event, {
      organizationId: account.organizationId,
      actorUserId: account.id,
    });
  }
}

interface MfaAttempt {
  id: string;
  ctx: Parameters<MfaAttempts['reserve']>[0];
}

// Efecto del reset del 2FA (ADR-020 §7), compartido entre el endpoint y el comando reset-mfa: borra
// el secreto y los códigos, revoca las sesiones, reinicia los dos contadores del 2FA (R-04) y deja el
// evento.
export async function clearMfa(
  tx: Transaction,
  user: { id: string; organizationId: string },
  audit: (event: AuditEventInput) => Promise<void>,
): Promise<void> {
  const userId = user.id;
  await tx.delete(userMfaRecoveryCode).where(eq(userMfaRecoveryCode.userId, userId));
  await tx.delete(userMfa).where(eq(userMfa.userId, userId));
  const revoked = await tx
    .update(authSession)
    .set({ revokedAt: sql`now()`, revokedReason: 'MFA_RESET' })
    .where(and(eq(authSession.userId, userId), isNull(authSession.revokedAt)))
    .returning({ id: authSession.id });
  await resetMfaCounters(tx, user, 'MFA_RESET');
  await audit({
    action: 'mfa.reset',
    entityType: 'user_mfa',
    entityId: userId,
    after: { confirmedAt: null },
    reason: `2FA borrado; ${revoked.length} sesiones revocadas; contadores del 2FA en cero`,
  });
}
