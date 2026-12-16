import { appUser, type Database, organization, userMfa } from '@sisrep/db';
import { and, eq, sql } from 'drizzle-orm';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { clearMfa } from '../modules/auth/index.js';

// ADR-020 §7: borra el 2FA desde el servidor, el camino de recuperación cuando el único ADMIN perdió
// el teléfono y los códigos. Mismo efecto que POST /users/:id/mfa-reset; se audita como acción de
// sistema. En el siguiente login, un ADMIN queda obligado a enrolar de nuevo.

export class ResetMfaError extends Error {
  override readonly name = 'ResetMfaError';
}

export async function resetMfa(
  db: Database,
  input: { username: string; organization?: string | undefined },
): Promise<{ userId: string }> {
  return db.transaction(async (tx) => {
    const orgs = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(input.organization ? eq(organization.slug, input.organization) : sql`true`)
      .limit(2);
    if (orgs.length === 0) throw new ResetMfaError('No existe esa organización.');
    if (orgs.length > 1) {
      throw new ResetMfaError('Hay más de una organización: indica --org <slug>.');
    }
    const organizationId = orgs[0]!.id;
    const [user] = await tx
      .select({ id: appUser.id, hasMfa: sql<boolean>`${userMfa.userId} is not null` })
      .from(appUser)
      .leftJoin(userMfa, eq(userMfa.userId, appUser.id))
      .where(
        and(
          eq(appUser.organizationId, organizationId),
          sql`lower(${appUser.username}) = lower(${input.username})`,
          eq(appUser.isSupport, false),
        ),
      );
    if (!user) throw new ResetMfaError(`El usuario "${input.username}" no existe.`);
    if (!user.hasMfa) throw new ResetMfaError(`El usuario "${input.username}" no tiene 2FA.`);
    await clearMfa(tx, { id: user.id, organizationId }, (event) =>
      recordAuditEvent(tx, event, systemAuditContext(organizationId, 'reset-mfa')),
    );
    return { userId: user.id };
  });
}
