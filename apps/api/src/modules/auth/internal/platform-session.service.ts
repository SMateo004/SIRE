import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  type Database,
  platformAdmin,
  platformAdminMfa,
  platformRefreshToken,
  platformSession,
  type Transaction,
} from '@sisrep/db';
import type { TokenScope } from '@sisrep/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { recordPlatformEvent } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { type PlatformRouteOptions, requestContext } from '../../../infra/http/index.js';
import { DEFAULT_AUTH_POLICY } from './auth-policy.js';
import { CredentialAttempts, LOGIN_ATTEMPT_REASONS } from './credential-attempts.js';
import { generateRefreshToken, hashRefreshToken } from './refresh-token.js';
import { type ClientMeta, type IssuedTokens, RefreshRejectedError } from './session.service.js';
import { stepUpRequired } from './step-up.js';
import { ACCESS_TOKEN_TTL_SECONDS, TokenService } from './token.service.js';

// Sesiones del admin de plataforma (ADR-039). Las mismas reglas que las de tienda (ADR-005), con los
// plazos por defecto: no hay organización que los ajuste.

export interface PlatformAccount {
  id: string;
  username: string;
  fullName: string;
  status: 'PENDING_PASSWORD_CHANGE' | 'ACTIVE' | 'DISABLED';
  mfaConfirmed: boolean;
}

export interface PlatformAuth {
  account: PlatformAccount;
  sessionId: string;
  scope: TokenScope;
  // Solo desde la sesión que cambió la contraseña temporal se puede enrolar el 2FA.
  canEnroll: boolean;
}

type Executor = Database | Transaction;

export async function loadPlatformAccount(
  db: Executor,
  platformAdminId: string,
): Promise<PlatformAccount | null> {
  const [row] = await db
    .select({
      id: platformAdmin.id,
      username: platformAdmin.username,
      fullName: platformAdmin.fullName,
      status: platformAdmin.status,
      mfaConfirmed: sql<boolean>`${platformAdminMfa.confirmedAt} is not null`,
    })
    .from(platformAdmin)
    .leftJoin(platformAdminMfa, eq(platformAdminMfa.platformAdminId, platformAdmin.id))
    .where(eq(platformAdmin.id, platformAdminId));
  return row ?? null;
}

// El 2FA es obligatorio: sin él solo se puede enrolar; con él, verificarlo en cada sesión.
export function platformScopeFor(account: PlatformAccount, mfaVerified: boolean): TokenScope {
  if (account.status === 'PENDING_PASSWORD_CHANGE') return 'password_change';
  if (!account.mfaConfirmed) return 'mfa_enroll';
  return mfaVerified ? 'full' : 'mfa_verify';
}

@Injectable()
export class PlatformSessionService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tokens: TokenService,
    private readonly attempts: CredentialAttempts,
  ) {}

  // La contraseña ya se verificó. El acierto es parcial (falta el 2FA): no reinicia contadores.
  async signIn(
    platformAdminId: string,
    attemptId: string,
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    return this.db.transaction(async (tx) => {
      await this.attempts.close(tx, attemptId, null, LOGIN_ATTEMPT_REASONS.partial, true);
      const account = (await loadPlatformAccount(tx, platformAdminId))!;
      const tokens = await this.create(tx, account, meta);
      await recordPlatformEvent(tx, {
        action: 'platform.login_succeeded',
        platformAdminId,
        entityType: 'platform_session',
        entityId: tokens.sessionId,
        details: { username: account.username },
      });
      return tokens;
    });
  }

  async create(
    tx: Transaction,
    account: PlatformAccount,
    meta: ClientMeta,
    options: { temporaryPasswordChanged?: boolean } = {},
  ): Promise<IssuedTokens> {
    const [session] = await tx
      .insert(platformSession)
      .values({
        platformAdminId: account.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        absoluteExpiresAt: sql`now() + make_interval(hours => ${DEFAULT_AUTH_POLICY.absoluteHours})`,
        ...(options.temporaryPasswordChanged && { temporaryPasswordChangedAt: sql`now()` }),
      })
      .returning({ id: platformSession.id, absoluteExpiresAt: platformSession.absoluteExpiresAt });
    const raw = generateRefreshToken();
    await tx.insert(platformRefreshToken).values({
      sessionId: session!.id,
      tokenHash: hashRefreshToken(raw),
      expiresAt: session!.absoluteExpiresAt,
    });
    return { ...(await this.accessToken(account, session!.id, false)), refreshToken: raw };
  }

  async accessToken(
    account: PlatformAccount,
    sessionId: string,
    mfaVerified: boolean,
  ): Promise<IssuedTokens> {
    const scope = platformScopeFor(account, mfaVerified);
    const accessToken = await this.tokens.signPlatform({ sub: account.id, sid: sessionId, scope });
    return {
      kind: 'platform',
      sessionId,
      accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      scope,
    };
  }

  async authorize(
    token: string,
    method: string,
    route: PlatformRouteOptions,
  ): Promise<PlatformAuth> {
    const claims = token ? await this.tokens.verifyPlatform(token) : null;
    if (!claims) throw new UnauthorizedException();
    const session = await this.activeSession(claims.sid);
    if (!session || session.account.id !== claims.sub) throw new UnauthorizedException();
    if (!route.scopes.includes(claims.scope)) throw new ForbiddenException();
    // Cambiar algo exige un TOTP de los últimos minutos (ADR-025 §2).
    if (route.stepUp && method !== 'GET' && method !== 'HEAD' && !session.recentMfa) {
      throw stepUpRequired();
    }
    const store = requestContext.current();
    if (store) store.platformAdminId = session.account.id;
    await this.touch(claims.sid);
    return {
      account: session.account,
      sessionId: claims.sid,
      scope: claims.scope,
      canEnroll: session.temporaryPasswordChangedAt !== null,
    };
  }

  async activeSession(sessionId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        platformAdminId: platformSession.platformAdminId,
        lastSeenAt: platformSession.lastSeenAt,
        absoluteExpiresAt: platformSession.absoluteExpiresAt,
        revokedAt: platformSession.revokedAt,
        mfaVerifiedAt: platformSession.mfaVerifiedAt,
        temporaryPasswordChangedAt: platformSession.temporaryPasswordChangedAt,
        // Con el reloj de la base, el mismo que fijó mfa_verified_at.
        recentMfa: sql<boolean>`coalesce(${platformSession.mfaVerifiedAt}
          > now() - make_interval(mins => ${DEFAULT_AUTH_POLICY.stepUpMinutes}), false)`,
      })
      .from(platformSession)
      .where(eq(platformSession.id, sessionId));
    if (!row || row.revokedAt) return null;
    const now = Date.now();
    if (row.absoluteExpiresAt.getTime() <= now) return null;
    if (row.lastSeenAt.getTime() + DEFAULT_AUTH_POLICY.idleMinutes * 60_000 <= now) return null;
    const account = await loadPlatformAccount(db, row.platformAdminId);
    if (!account || account.status === 'DISABLED') return null;
    return { ...row, account };
  }

  async owns(raw: string): Promise<boolean> {
    const [found] = await this.db
      .select({ id: platformRefreshToken.id })
      .from(platformRefreshToken)
      .where(eq(platformRefreshToken.tokenHash, hashRefreshToken(raw)));
    return found !== undefined;
  }

  // Rotación (ADR-005 §2): reutilizar un refresh revoca la sesión entera.
  async refresh(raw: string): Promise<IssuedTokens> {
    const hash = hashRefreshToken(raw);
    const outcome = await this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({
          id: platformRefreshToken.id,
          sessionId: platformRefreshToken.sessionId,
          expiresAt: platformRefreshToken.expiresAt,
        })
        .from(platformRefreshToken)
        .where(eq(platformRefreshToken.tokenHash, hash));
      if (!found) return null;
      const session = await this.activeSession(found.sessionId, tx);
      if (!session) return null;
      const [claimed] = await tx
        .update(platformRefreshToken)
        .set({ usedAt: sql`now()` })
        .where(and(eq(platformRefreshToken.id, found.id), isNull(platformRefreshToken.usedAt)))
        .returning({ id: platformRefreshToken.id });
      if (!claimed) {
        await this.revokeInTx(tx, found.sessionId, 'REFRESH_REUSE');
        await recordPlatformEvent(tx, {
          action: 'platform.refresh_reuse_detected',
          platformAdminId: session.account.id,
          entityType: 'platform_session',
          entityId: found.sessionId,
        });
        return null;
      }
      if (found.expiresAt.getTime() <= Date.now()) return null;
      const next = generateRefreshToken();
      await tx.insert(platformRefreshToken).values({
        sessionId: found.sessionId,
        tokenHash: hashRefreshToken(next),
        expiresAt: session.absoluteExpiresAt,
      });
      await tx
        .update(platformSession)
        .set({ lastSeenAt: sql`now()` })
        .where(eq(platformSession.id, found.sessionId));
      const issued = await this.accessToken(
        session.account,
        found.sessionId,
        session.mfaVerifiedAt !== null,
      );
      return { ...issued, refreshToken: next };
    });
    if (!outcome) throw new RefreshRejectedError('platform');
    return outcome;
  }

  private async touch(sessionId: string): Promise<void> {
    await this.db
      .update(platformSession)
      .set({ lastSeenAt: sql`now()` })
      .where(
        and(
          eq(platformSession.id, sessionId),
          sql`${platformSession.lastSeenAt} < now() - interval '1 minute'`,
        ),
      );
  }

  async revokeInTx(tx: Executor, sessionId: string, reason: string): Promise<void> {
    await tx
      .update(platformSession)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(and(eq(platformSession.id, sessionId), isNull(platformSession.revokedAt)));
  }

  async revokeAllInTx(tx: Transaction, platformAdminId: string, reason: string): Promise<void> {
    await tx
      .update(platformSession)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(
        and(
          eq(platformSession.platformAdminId, platformAdminId),
          isNull(platformSession.revokedAt),
        ),
      );
  }
}
