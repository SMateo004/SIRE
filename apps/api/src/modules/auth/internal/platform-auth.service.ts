import { Inject, Injectable } from '@nestjs/common';
import {
  type Database,
  platformAdmin,
  platformAdminMfa,
  platformRecoveryCode,
  platformSession,
  type Transaction,
} from '@sisrep/db';
import type { PlatformAuditAction } from '@sisrep/shared';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { recordPlatformEvent } from '../../../infra/audit/index.js';
import {
  generateTemporaryPassword,
  generateTotpSecret,
  keyedHash,
  openSecret,
  otpauthUri,
  PasswordHasher,
  sealSecret,
  verifyTotp,
} from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { ValidationError } from '../../../infra/http/index.js';
import { DEFAULT_AUTH_POLICY } from './auth-policy.js';
import { CredentialAttempts, LOGIN_ATTEMPT_REASONS, loginFailed } from './credential-attempts.js';
import { LoginService } from './login.service.js';
import { mfaFailed } from './mfa-attempts.js';
import {
  enrollSessionRequired,
  formatRecoveryCode,
  mfaAlreadyConfirmed,
  MfaKeys,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
} from './mfa.service.js';
import { normalizePassword, type PasswordIssue, PasswordPolicy } from './password-policy.js';
import { ISSUE_MESSAGES } from './password.service.js';
import {
  loadPlatformAccount,
  type PlatformAuth,
  PlatformSessionService,
} from './platform-session.service.js';
import type { ClientMeta, IssuedTokens } from './session.service.js';

const RECOVERY_CODE_LENGTH = 16;
export const PLATFORM_TOTP_ISSUER = 'SIS REP (plataforma)';
// Códigos del 2FA fallados que aguanta una sesión antes de revocarse.
const MAX_SESSION_MFA_FAILURES = 5;

// Cuenta propia del admin de plataforma (ADR-039): contraseña y 2FA obligatorio, con las mismas
// piezas que las cuentas de tienda (política de contraseñas, TOTP cifrado, códigos de recuperación y
// la espera progresiva de ADR-023).
@Injectable()
export class PlatformAuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly policy: PasswordPolicy,
    private readonly keys: MfaKeys,
    private readonly attempts: CredentialAttempts,
    private readonly logins: LoginService,
    private readonly sessions: PlatformSessionService,
  ) {}

  async changePassword(
    auth: PlatformAuth,
    input: { currentPassword: string; newPassword: string },
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const { account } = auth;
    const current = normalizePassword(input.currentPassword);
    const next = normalizePassword(input.newPassword);
    const key = { organizationId: null, username: `platform:${account.id}`, ip: meta.ip };
    const attemptId = await this.attempts.reserve(key, { ...DEFAULT_AUTH_POLICY });
    const [row] = await this.db
      .select({ passwordHash: platformAdmin.passwordHash })
      .from(platformAdmin)
      .where(eq(platformAdmin.id, account.id));
    if (!(await this.logins.verifyOrDummy(row?.passwordHash, current))) {
      await this.attempts.fail(attemptId, LOGIN_ATTEMPT_REASONS.badCredentials, null, {
        ...DEFAULT_AUTH_POLICY,
      });
      throw loginFailed();
    }
    await this.attempts.close(this.db, attemptId, null, LOGIN_ATTEMPT_REASONS.confirmed, true);
    const issues: PasswordIssue[] = this.policy.validate(next, {
      username: account.username,
      fullName: account.fullName,
      currentPassword: current,
    });
    if (issues.length > 0) {
      throw new ValidationError(
        issues.map((i) => ({ path: 'newPassword', message: ISSUE_MESSAGES[i] })),
      );
    }
    const newHash = await this.hasher.hash(next);

    return this.db.transaction(async (tx) => {
      // Condicional al hash verificado: de dos cambios simultáneos gana uno.
      const [changed] = await tx
        .update(platformAdmin)
        .set({
          passwordHash: newHash,
          status: sql`case when ${platformAdmin.status} = 'PENDING_PASSWORD_CHANGE' then 'ACTIVE'::platform_admin_status else ${platformAdmin.status} end`,
          passwordExpiresAt: null,
        })
        .where(
          and(eq(platformAdmin.id, account.id), eq(platformAdmin.passwordHash, row!.passwordHash)),
        )
        .returning({ id: platformAdmin.id });
      if (!changed) throw loginFailed();
      await this.sessions.revokeAllInTx(tx, account.id, 'PASSWORD_CHANGED');
      const fresh = (await loadPlatformAccount(tx, account.id))!;
      const tokens = await this.sessions.create(tx, fresh, meta, {
        temporaryPasswordChanged: account.status === 'PENDING_PASSWORD_CHANGE',
      });
      await this.record(tx, account.id, 'platform.password_changed');
      return tokens;
    });
  }

  async startEnrollment(auth: PlatformAuth): Promise<{ otpauthUri: string }> {
    const { account } = auth;
    if (account.mfaConfirmed) throw mfaAlreadyConfirmed();
    if (!auth.canEnroll) throw enrollSessionRequired();
    const secret = generateTotpSecret();
    const sealed = sealSecret(this.keys.encryption, secret);
    const [written] = await this.db
      .insert(platformAdminMfa)
      .values({
        platformAdminId: account.id,
        totpSecretEncrypted: sealed,
        enrollSessionId: auth.sessionId,
      })
      .onConflictDoUpdate({
        target: platformAdminMfa.platformAdminId,
        set: {
          totpSecretEncrypted: sealed,
          enrollSessionId: auth.sessionId,
          lastUsedStep: null,
          confirmedAt: null,
        },
        setWhere: isNull(platformAdminMfa.confirmedAt),
      })
      .returning({ id: platformAdminMfa.platformAdminId });
    if (!written) throw mfaAlreadyConfirmed();
    return { otpauthUri: otpauthUri(secret, account.username, PLATFORM_TOTP_ISSUER) };
  }

  async confirmEnrollment(
    auth: PlatformAuth,
    code: string,
    meta: ClientMeta,
  ): Promise<{ tokens: IssuedTokens; recoveryCodes: string[] }> {
    const { account } = auth;
    if (account.mfaConfirmed) throw mfaAlreadyConfirmed();
    if (!auth.canEnroll) throw enrollSessionRequired();
    const attemptId = await this.reserveCode(auth, meta);
    const [row] = await this.db
      .select()
      .from(platformAdminMfa)
      .where(eq(platformAdminMfa.platformAdminId, account.id));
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
    if (issued === null || step === null) return this.failCode(auth, attemptId);

    return this.db.transaction(async (tx) => {
      const [confirmed] = await tx
        .update(platformAdminMfa)
        .set({ confirmedAt: sql`now()`, lastUsedStep: BigInt(step) })
        .where(
          and(
            eq(platformAdminMfa.platformAdminId, account.id),
            isNull(platformAdminMfa.confirmedAt),
            eq(platformAdminMfa.totpSecretEncrypted, issued.totpSecretEncrypted),
          ),
        )
        .returning({ id: platformAdminMfa.platformAdminId });
      if (!confirmed) throw mfaFailed();
      await this.succeedCode(tx, auth, attemptId, true);
      const recoveryCodes = await this.replaceRecoveryCodes(tx, account.id);
      await this.record(tx, account.id, 'platform.mfa_enrolled');
      const fresh = (await loadPlatformAccount(tx, account.id))!;
      const tokens = await this.sessions.accessToken(fresh, auth.sessionId, true);
      return { tokens, recoveryCodes };
    });
  }

  // Desafío del ingreso: un TOTP (vale como paso reciente) o un código de recuperación (no).
  async verify(
    auth: PlatformAuth,
    input: { code?: string | undefined; recoveryCode?: string | undefined },
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const attemptId = await this.reserveCode(auth, meta);
    const byTotp = input.code !== undefined;
    const ok = byTotp
      ? await this.consumeTotp(auth.account.id, input.code!)
      : await this.consumeRecoveryCode(auth.account.id, input.recoveryCode ?? '');
    if (!ok) return this.failCode(auth, attemptId);
    await this.db.transaction((tx) => this.succeedCode(tx, auth, attemptId, byTotp));
    return this.sessions.accessToken(auth.account, auth.sessionId, true);
  }

  async stepUp(auth: PlatformAuth, code: string, meta: ClientMeta): Promise<void> {
    const attemptId = await this.reserveCode(auth, meta);
    if (!(await this.consumeTotp(auth.account.id, code))) return this.failCode(auth, attemptId);
    await this.db.transaction((tx) => this.succeedCode(tx, auth, attemptId, true));
  }

  async regenerateRecoveryCodes(
    auth: PlatformAuth,
    code: string,
    meta: ClientMeta,
  ): Promise<string[]> {
    await this.stepUp(auth, code, meta);
    return this.db.transaction(async (tx) => {
      const codes = await this.replaceRecoveryCodes(tx, auth.account.id);
      await this.record(tx, auth.account.id, 'platform.recovery_codes_regenerated');
      return codes;
    });
  }

  async logout(auth: PlatformAuth): Promise<void> {
    await this.sessions.revokeInTx(this.db, auth.sessionId, 'LOGOUT');
  }

  async logoutAll(auth: PlatformAuth): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.sessions.revokeAllInTx(tx, auth.account.id, 'LOGOUT_ALL');
      await this.record(tx, auth.account.id, 'platform.logout_all');
    });
  }

  private record(tx: Transaction, platformAdminId: string, action: PlatformAuditAction) {
    return recordPlatformEvent(tx, {
      action,
      platformAdminId,
      entityType: 'platform_admin',
      entityId: platformAdminId,
    });
  }

  private reserveCode(auth: PlatformAuth, meta: ClientMeta): Promise<string> {
    return this.attempts.reserve(
      { organizationId: null, username: `2fa:${auth.account.id}`, ip: meta.ip },
      { ...DEFAULT_AUTH_POLICY },
    );
  }

  private async failCode(auth: PlatformAuth, attemptId: string): Promise<never> {
    await this.db.transaction(async (tx) => {
      await this.attempts.close(tx, attemptId, null, LOGIN_ATTEMPT_REASONS.badCredentials, false);
      const [session] = await tx
        .update(platformSession)
        .set({ mfaFailures: sql`${platformSession.mfaFailures} + 1` })
        .where(eq(platformSession.id, auth.sessionId))
        .returning({ failures: platformSession.mfaFailures });
      if (session!.failures >= MAX_SESSION_MFA_FAILURES) {
        await this.sessions.revokeInTx(tx, auth.sessionId, 'MFA_FAILURES');
      }
      await this.record(tx, auth.account.id, 'platform.mfa_failed');
    });
    throw mfaFailed();
  }

  private async succeedCode(
    tx: Transaction,
    auth: PlatformAuth,
    attemptId: string,
    recent: boolean,
  ): Promise<void> {
    await this.attempts.close(tx, attemptId, null, LOGIN_ATTEMPT_REASONS.success, true);
    await tx
      .update(platformSession)
      .set({
        mfaFailures: 0,
        mfaVerifiedAt: recent
          ? sql`now()`
          : sql`coalesce(${platformSession.mfaVerifiedAt}, now() - interval '1 day')`,
      })
      .where(eq(platformSession.id, auth.sessionId));
    await tx
      .update(platformAdmin)
      .set({ lastLoginAt: sql`now()` })
      .where(eq(platformAdmin.id, auth.account.id));
  }

  // El UPDATE condicional al paso deja pasar a uno solo de dos usos del mismo código.
  private async consumeTotp(platformAdminId: string, code: string): Promise<boolean> {
    const [row] = await this.db
      .select()
      .from(platformAdminMfa)
      .where(eq(platformAdminMfa.platformAdminId, platformAdminId));
    if (!row?.confirmedAt) return false;
    const step = verifyTotp(
      openSecret(this.keys.encryption, row.totpSecretEncrypted),
      code,
      Date.now(),
      row.lastUsedStep === null ? null : Number(row.lastUsedStep),
    );
    if (step === null) return false;
    const [claimed] = await this.db
      .update(platformAdminMfa)
      .set({ lastUsedStep: BigInt(step) })
      .where(
        and(
          eq(platformAdminMfa.platformAdminId, platformAdminId),
          or(
            isNull(platformAdminMfa.lastUsedStep),
            sql`${platformAdminMfa.lastUsedStep} < ${step}`,
          ),
        ),
      )
      .returning({ id: platformAdminMfa.platformAdminId });
    return claimed !== undefined;
  }

  private async consumeRecoveryCode(platformAdminId: string, input: string): Promise<boolean> {
    const code = normalizeRecoveryCode(input);
    const ring = this.keys.recoveryHmac;
    const candidates = [ring.current, ...(ring.previous ? [ring.previous] : [])].map((k) =>
      keyedHash(k.key, code).toString('hex'),
    );
    const [claimed] = await this.db
      .update(platformRecoveryCode)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(platformRecoveryCode.platformAdminId, platformAdminId),
          inArray(platformRecoveryCode.codeHash, candidates),
          isNull(platformRecoveryCode.usedAt),
        ),
      )
      .returning({ id: platformRecoveryCode.id });
    return claimed !== undefined;
  }

  private async replaceRecoveryCodes(tx: Transaction, platformAdminId: string): Promise<string[]> {
    await tx
      .delete(platformRecoveryCode)
      .where(eq(platformRecoveryCode.platformAdminId, platformAdminId));
    const { id, key } = this.keys.recoveryHmac.current;
    const raw = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
      generateTemporaryPassword(RECOVERY_CODE_LENGTH),
    );
    await tx.insert(platformRecoveryCode).values(
      raw.map((code) => ({
        platformAdminId,
        keyId: id,
        codeHash: keyedHash(key, code).toString('hex'),
      })),
    );
    return raw.map(formatRecoveryCode);
  }
}
