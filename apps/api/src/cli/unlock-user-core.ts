import { appUser, type Database, loginAttempt, organization } from '@sisrep/db';
import { and, eq, sql } from 'drizzle-orm';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { LOGIN_ATTEMPT_REASONS } from '../modules/auth/index.js';

// ADR-005 §4: desbloquea una cuenta desde el servidor. Borra locked_until y el contador, y deja un
// acierto UNLOCKED en login_attempt para que el retraso progresivo también empiece de cero.

export class UnlockUserError extends Error {
  override readonly name = 'UnlockUserError';
}

export interface UnlockUserResult {
  userId: string;
  wasLocked: boolean;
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
        lockedUntil: appUser.lockedUntil,
        failedLoginCount: appUser.failedLoginCount,
      })
      .from(appUser)
      .where(
        and(
          eq(appUser.organizationId, organizationId),
          sql`lower(${appUser.username}) = lower(${input.username})`,
        ),
      );
    if (!user) throw new UnlockUserError(`El usuario "${input.username}" no existe.`);

    await tx
      .update(appUser)
      .set({ lockedUntil: null, failedLoginCount: 0 })
      .where(eq(appUser.id, user.id));
    await tx.insert(loginAttempt).values({
      organizationId,
      usernameAttempted: user.username,
      userId: user.id,
      ip: null,
      success: true,
      reason: LOGIN_ATTEMPT_REASONS.unlocked,
    });
    await recordAuditEvent(
      tx,
      {
        action: 'auth.unlocked',
        entityType: 'app_user',
        entityId: user.id,
        before: { lockedUntil: user.lockedUntil, failedLoginCount: user.failedLoginCount },
        after: { lockedUntil: null, failedLoginCount: 0 },
        reason: 'Desbloqueo desde el servidor (unlock-user)',
      },
      systemAuditContext(organizationId, 'unlock-user'),
    );
    const wasLocked = user.lockedUntil !== null && user.lockedUntil.getTime() > Date.now();
    return { userId: user.id, wasLocked };
  });
}
