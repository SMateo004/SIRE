import { appUser, type Database, organization } from '@sisrep/db';
import { and, eq, sql } from 'drizzle-orm';
import { recordAuditEvent, systemAuditContext } from '../infra/audit/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';
import { applyPasswordReset, readAuthPolicy } from '../modules/auth/index.js';

// ADR-024 §6: reset desde el servidor, el camino de recuperación cuando no hay otro admin. Mismo efecto
// que el reset por la API; se audita como acción de sistema.

export class ResetPasswordError extends Error {
  override readonly name = 'ResetPasswordError';
}

export interface ResetPasswordResult {
  userId: string;
  temporaryPassword: string;
  expiresAt: Date;
}

export async function resetPassword(
  db: Database,
  input: { username: string; organization?: string | undefined },
  hasher = new PasswordHasher(),
): Promise<ResetPasswordResult> {
  const orgs = await db
    .select({ id: organization.id })
    .from(organization)
    .where(input.organization ? eq(organization.slug, input.organization) : sql`true`)
    .limit(2);
  if (orgs.length === 0) throw new ResetPasswordError('No existe esa organización.');
  if (orgs.length > 1) {
    throw new ResetPasswordError('Hay más de una organización: indica --org <slug>.');
  }
  const organizationId = orgs[0]!.id;
  const [user] = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(
      and(
        eq(appUser.organizationId, organizationId),
        sql`lower(${appUser.username}) = lower(${input.username})`,
        eq(appUser.isSupport, false),
      ),
    );
  if (!user) throw new ResetPasswordError(`El usuario "${input.username}" no existe.`);

  const temporaryPassword = generateTemporaryPassword();
  const temporaryHash = await hasher.hash(temporaryPassword);
  const policy = await readAuthPolicy(db, organizationId);
  const expiresAt = await db.transaction((tx) =>
    applyPasswordReset(
      tx,
      { id: user.id, organizationId },
      temporaryHash,
      policy.temporaryPasswordHours,
      (event) => recordAuditEvent(tx, event, systemAuditContext(organizationId, 'reset-password')),
    ),
  );
  return { userId: user.id, temporaryPassword, expiresAt };
}

// La temporal sale solo por la salida estándar, nunca por el logger estructurado: así no puede
// terminar en un archivo ni en un recolector de logs (ADR-024 §6).
export function printTemporaryPassword(
  username: string,
  result: ResetPasswordResult,
  write: (text: string) => void = (text) => {
    process.stdout.write(text);
  },
): void {
  write(
    [
      `Contraseña de "${username}" reseteada. Todas sus sesiones quedaron cerradas.`,
      `  Contraseña temporal (se muestra una sola vez): ${result.temporaryPassword}`,
      `  Vence: ${result.expiresAt.toISOString()}`,
      'Debe cambiarla en el primer ingreso.',
      '',
    ].join('\n'),
  );
}
