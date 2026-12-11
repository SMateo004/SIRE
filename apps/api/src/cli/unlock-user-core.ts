import { appUser, type Database, loginAttempt, mfaAttempt, organization } from '@sisrep/db';
import { and, eq, sql } from 'drizzle-orm';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { LOGIN_ATTEMPT_REASONS, MFA_ATTEMPT_REASONS } from '../modules/auth/index.js';

// ADR-023 (reemplaza ADR-005 §4): no hay bloqueo duro. "Desbloquear" es reiniciar la espera: deja el
// contador en cero y un acierto UNLOCKED en login_attempt, así el retraso empieza de cero. También
// reinicia el contador del 2FA (R-04) con un UNLOCKED en mfa_attempt.

export class UnlockUserError extends Error {
  override readonly name = 'UnlockUserError';
}

export interface UnlockUserResult {
  userId: string;
  // Fallos acumulados desde el último acierto antes de reiniciar.
  previousFailures: number;
}

export async function unlockUser(
  db: Database,
  input: { username: string; organization?: string | undefined },
): Promise<UnlockUserResult> {
  return db.transaction(async (tx) => {
    const orgs = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(input.organization ? eq(organization.slug, input.organization) : sql`true`)
      .limit(2);
    if (orgs.length === 0) throw new UnlockUserError('No existe esa organización.');
    if (orgs.length > 1) {
      throw new UnlockUserError('Hay más de una organización: indica --org <slug>.');
    }
    const organizationId = orgs[0]!.id;

    const [user] = await tx
      .select({
        id: appUser.id,
        username: appUser.username,
        failedLoginCount: appUser.failedLoginCount,
      })
      .from(appUser)
      .where(
        and(
          eq(appUser.organizationId, organizationId),
          sql`lower(${appUser.username}) = lower(${input.username})`,
          eq(appUser.isSupport, false),
        ),
      );
    if (!user) throw new UnlockUserError(`El usuario "${input.username}" no existe.`);

    await tx.update(appUser).set({ failedLoginCount: 0 }).where(eq(appUser.id, user.id));
    await tx.insert(loginAttempt).values({
      organizationId,
      usernameAttempted: user.username,
      userId: user.id,
      ip: null,
      success: true,
      reason: LOGIN_ATTEMPT_REASONS.unlocked,
    });
    await tx.insert(mfaAttempt).values({
      organizationId,
      userId: user.id,
      purpose: 'UNLOCK',
      success: true,
      reason: MFA_ATTEMPT_REASONS.unlocked,
    });
    await recordAuditEvent(
      tx,
      {
        action: 'auth.unlocked',
        entityType: 'app_user',
        entityId: user.id,
        before: { failedLoginCount: user.failedLoginCount },
        after: { failedLoginCount: 0 },
        reason: 'Reinicio de la espera desde el servidor (unlock-user)',
      },
      systemAuditContext(organizationId, 'unlock-user'),
    );
    return { userId: user.id, previousFailures: user.failedLoginCount };
  });
}
