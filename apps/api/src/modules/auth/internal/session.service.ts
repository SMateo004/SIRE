import { Inject, Injectable } from '@nestjs/common';
import {
  authSession,
  type Database,
  platformAdmin,
  refreshToken,
  type Transaction,
} from '@sisrep/db';
import type { TokenScope } from '@sisrep/shared';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { type AccountState, loadAccountState, scopeFor } from './account-state.js';
import { AuthPolicyService } from './auth-policy.js';
import { generateRefreshToken, hashRefreshToken } from './refresh-token.js';
import { ACCESS_TOKEN_TTL_SECONDS, TokenService } from './token.service.js';

// ADR-039: una sesión de soporte dura poco y no se refresca.
export const SUPPORT_SESSION_SECONDS = 30 * 60;

export interface IssuedTokens {
  // De quién es el token: la web elige con esto qué mostrar.
  kind: 'platform' | 'store';
  sessionId: string;
  accessToken: string;
  expiresIn: number;
  scope: TokenScope;
  // Solo al crear la sesión o al rotar: viaja en la cookie, nunca en el cuerpo.
  refreshToken?: string;
}

export interface ClientMeta {
  ip: string | null;
  userAgent: string | null;
}

export type RevokeReason = 'LOGOUT' | 'LOGOUT_ALL' | 'REFRESH_REUSE';

export class RefreshRejectedError extends Error {
  override readonly name = 'RefreshRejectedError';
}

// Una sesión es la familia de refresh tokens (ADR-005 §2 y §3).
@Injectable()
export class SessionService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tokens: TokenService,
    private readonly policies: AuthPolicyService,
    private readonly audit: AuditService,
  ) {}

  async create(
    tx: Transaction,
    account: AccountState,
    branchId: string | null,
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const policy = await this.policies.get(account.organizationId);
    const [session] = await tx
      .insert(authSession)
      .values({
        userId: account.id,
        activeBranchId: branchId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        absoluteExpiresAt: sql`now() + make_interval(hours => ${policy.absoluteHours})`,
        // Toda sesión nace de una contraseña recién verificada (ADR-031).
        passwordVerifiedAt: sql`now()`,
      })
      .returning({ id: authSession.id, absoluteExpiresAt: authSession.absoluteExpiresAt });
    const raw = generateRefreshToken();
    await tx.insert(refreshToken).values({
      sessionId: session!.id,
      tokenHash: hashRefreshToken(raw),
      expiresAt: session!.absoluteExpiresAt,
    });
    return { ...(await this.accessToken(account, session!.id, branchId)), refreshToken: raw };
  }

  async accessToken(
    account: AccountState,
    sessionId: string,
    branchId: string | null,
    // true si la sesión ya verificó el 2FA (auth_session.mfa_verified_at no es nulo).
    mfaVerified = false,
  ): Promise<IssuedTokens> {
    const scope = scopeFor(account, mfaVerified);
    // Sin refresh, el access token del soporte dura lo que dura su sesión.
    const expiresIn = account.isSupport ? SUPPORT_SESSION_SECONDS : ACCESS_TOKEN_TTL_SECONDS;
    const accessToken = await this.tokens.sign(
      {
        sub: account.id,
        org: account.organizationId,
        sid: sessionId,
        branch: branchId,
        pv: account.permVersion,
        scope,
      },
      expiresIn,
    );
    return { kind: 'store', sessionId, accessToken, expiresIn, scope };
  }

  // Sesión de soporte (ADR-039): corta, sin refresh y atada al admin de plataforma que la abrió.
  async createSupport(
    tx: Transaction,
    account: AccountState,
    branchId: string | null,
    support: { platformAdminId: string; reason: string },
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const [session] = await tx
      .insert(authSession)
      .values({
        userId: account.id,
        activeBranchId: branchId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        absoluteExpiresAt: sql`now() + make_interval(secs => ${SUPPORT_SESSION_SECONDS})`,
        mfaVerifiedAt: sql`now()`,
        platformAdminId: support.platformAdminId,
        supportReason: support.reason,
      })
      .returning({ id: authSession.id });
    return this.accessToken(account, session!.id, branchId, true);
  }

  // Rotación (ADR-005 §2). El refresh se marca usado con un UPDATE condicional: si no actualiza
  // ninguna fila, es una reutilización y se revoca la sesión entera.
  async refresh(raw: string): Promise<IssuedTokens> {
    const hash = hashRefreshToken(raw);
    const outcome = await this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({
          id: refreshToken.id,
          sessionId: refreshToken.sessionId,
          expiresAt: refreshToken.expiresAt,
        })
        .from(refreshToken)
        .where(eq(refreshToken.tokenHash, hash));
      if (!found) return { kind: 'rejected' as const };

      const session = await this.activeSession(found.sessionId, tx);
      if (!session) return { kind: 'rejected' as const };

      const [claimed] = await tx
        .update(refreshToken)
        .set({ usedAt: sql`now()` })
        .where(and(eq(refreshToken.id, found.id), isNull(refreshToken.usedAt)))
        .returning({ id: refreshToken.id });
      if (!claimed) {
        await this.revokeInTx(tx, found.sessionId, 'REFRESH_REUSE');
        await this.audit.record(
          tx,
          {
            action: 'auth.refresh_reuse_detected',
            entityType: 'auth_session',
            entityId: found.sessionId,
            after: { revokedReason: 'REFRESH_REUSE' },
            reason: 'Se presentó un refresh token ya usado: sesión revocada',
          },
          { organizationId: session.account.organizationId, actorUserId: session.account.id },
        );
        return { kind: 'reused' as const };
      }
      if (found.expiresAt.getTime() <= Date.now()) return { kind: 'rejected' as const };

      const next = generateRefreshToken();
      await tx.insert(refreshToken).values({
        sessionId: found.sessionId,
        tokenHash: hashRefreshToken(next),
        expiresAt: session.absoluteExpiresAt,
      });
      await tx
        .update(authSession)
        .set({ lastSeenAt: sql`now()` })
        .where(eq(authSession.id, found.sessionId));
      const issued = await this.accessToken(
        session.account,
        found.sessionId,
        session.activeBranchId,
        session.mfaVerifiedAt !== null,
      );
      return { kind: 'ok' as const, tokens: { ...issued, refreshToken: next } };
    });
    if (outcome.kind !== 'ok') throw new RefreshRejectedError(outcome.kind);
    return outcome.tokens;
  }

  // Sesión vigente: no revocada, dentro de la vida máxima y de la inactividad, y de un usuario
  // que no está desactivado.
  async activeSession(sessionId: string, db: Database | Transaction = this.db) {
    const [row] = await db
      .select({
        userId: authSession.userId,
        activeBranchId: authSession.activeBranchId,
        lastSeenAt: authSession.lastSeenAt,
        absoluteExpiresAt: authSession.absoluteExpiresAt,
        revokedAt: authSession.revokedAt,
        mfaVerifiedAt: authSession.mfaVerifiedAt,
        platformAdminId: authSession.platformAdminId,
        platformAdminStatus: platformAdmin.status,
      })
      .from(authSession)
      .leftJoin(platformAdmin, eq(platformAdmin.id, authSession.platformAdminId))
      .where(eq(authSession.id, sessionId));
    if (!row || row.revokedAt) return null;
    const now = Date.now();
    if (row.absoluteExpiresAt.getTime() <= now) return null;
    const account = await loadAccountState(db, row.userId);
    if (!account || account.status === 'DISABLED') return null;
    // Tienda suspendida: no opera nadie, ni el soporte.
    if (account.organizationStatus !== 'ACTIVE') return null;
    // El usuario de soporte solo existe dentro de una sesión abierta por un admin de plataforma
    // vigente.
    if (account.isSupport && row.platformAdminStatus !== 'ACTIVE') return null;
    const policy = await this.policies.get(account.organizationId);
    if (row.lastSeenAt.getTime() + policy.idleMinutes * 60_000 <= now) return null;
    return { ...row, account };
  }

  async touch(sessionId: string): Promise<void> {
    // A lo sumo una escritura por minuto y sesión.
    await this.db
      .update(authSession)
      .set({ lastSeenAt: sql`now()` })
      .where(
        and(
          eq(authSession.id, sessionId),
          sql`${authSession.lastSeenAt} < now() - interval '1 minute'`,
        ),
      );
  }

  async revoke(sessionId: string, reason: RevokeReason): Promise<void> {
    await this.db.transaction((tx) => this.revokeInTx(tx, sessionId, reason));
  }

  async revokeAll(account: AccountState): Promise<number> {
    return this.db.transaction(async (tx) => {
      const revoked = await tx
        .update(authSession)
        .set({ revokedAt: sql`now()`, revokedReason: 'LOGOUT_ALL' })
        .where(and(eq(authSession.userId, account.id), isNull(authSession.revokedAt)))
        .returning({ id: authSession.id });
      await this.audit.record(tx, {
        action: 'auth.logout_all',
        entityType: 'app_user',
        entityId: account.id,
        reason: `Cierre de todas las sesiones (${revoked.length})`,
      });
      return revoked.length;
    });
  }

  async list(userId: string) {
    return this.db
      .select({
        id: authSession.id,
        createdAt: authSession.createdAt,
        lastSeenAt: authSession.lastSeenAt,
        ip: authSession.ip,
        userAgent: authSession.userAgent,
        activeBranchId: authSession.activeBranchId,
      })
      .from(authSession)
      .where(
        and(
          eq(authSession.userId, userId),
          isNull(authSession.revokedAt),
          sql`${authSession.absoluteExpiresAt} > now()`,
        ),
      )
      .orderBy(desc(authSession.lastSeenAt));
  }

  async setActiveBranch(sessionId: string, branchId: string): Promise<void> {
    await this.db
      .update(authSession)
      .set({ activeBranchId: branchId })
      .where(eq(authSession.id, sessionId));
  }

  // Todas las sesiones vigentes de un usuario, dentro de una transacción ajena (cambio y reset de
  // contraseña, ADR-024). Devuelve cuántas revocó.
  async revokeAllInTx(tx: Transaction, userId: string, reason: string): Promise<number> {
    const revoked = await tx
      .update(authSession)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(and(eq(authSession.userId, userId), isNull(authSession.revokedAt)))
      .returning({ id: authSession.id });
    return revoked.length;
  }

  // Revocar la sesión invalida todos sus refresh (ya no pasan activeSession).
  private async revokeInTx(tx: Transaction, sessionId: string, reason: RevokeReason) {
    await tx
      .update(authSession)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(and(eq(authSession.id, sessionId), isNull(authSession.revokedAt)));
  }
}
