import {
  type Database,
  platformAdmin,
  platformAdminMfa,
  platformRecoveryCode,
  platformSession,
} from '@sisrep/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordPlatformEvent } from '../infra/audit/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../infra/crypto/index.js';
import { DEFAULT_AUTH_POLICY } from '../modules/auth/index.js';

// ADR-039: el admin de plataforma se crea (y se recupera) solo desde el servidor. La contraseña
// temporal se genera aquí y se muestra una sola vez; el 2FA se enrola en el primer ingreso.

export const platformAdminInput = z.strictObject({
  username: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9._-]{3,32}$/,
      'de 3 a 32 caracteres: letras, números, punto, guion o guion bajo',
    ),
  fullName: z.string().trim().min(1).max(120).optional(),
  // Contraseña temporal nueva y 2FA borrado, para quien perdió el acceso.
  reset: z.boolean().default(false),
});
export type PlatformAdminInput = z.input<typeof platformAdminInput>;

export class PlatformAdminError extends Error {
  override readonly name = 'PlatformAdminError';
}

export async function createPlatformAdmin(
  db: Database,
  rawInput: PlatformAdminInput,
  hasher = new PasswordHasher(),
): Promise<{ platformAdminId: string; temporaryPassword: string; expiresAt: Date }> {
  const input = platformAdminInput.parse(rawInput);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hasher.hash(temporaryPassword);
  const expires = sql`now() + make_interval(hours => ${DEFAULT_AUTH_POLICY.temporaryPasswordHours})`;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('sisrep.platform_admin'))`);
    const [existing] = await tx
      .select({ id: platformAdmin.id })
      .from(platformAdmin)
      .where(sql`lower(${platformAdmin.username}) = lower(${input.username})`);
    const returning = { id: platformAdmin.id, expiresAt: platformAdmin.passwordExpiresAt };
    let row;
    if (input.reset) {
      if (!existing) throw new PlatformAdminError(`El usuario "${input.username}" no existe.`);
      [row] = await tx
        .update(platformAdmin)
        .set({
          passwordHash,
          status: 'PENDING_PASSWORD_CHANGE',
          passwordExpiresAt: expires,
          ...(input.fullName !== undefined && { fullName: input.fullName }),
        })
        .where(eq(platformAdmin.id, existing.id))
        .returning(returning);
      await tx.delete(platformAdminMfa).where(eq(platformAdminMfa.platformAdminId, existing.id));
      await tx
        .delete(platformRecoveryCode)
        .where(eq(platformRecoveryCode.platformAdminId, existing.id));
      await tx
        .update(platformSession)
        .set({ revokedAt: sql`now()`, revokedReason: 'ADMIN_RESET' })
        .where(
          and(eq(platformSession.platformAdminId, existing.id), isNull(platformSession.revokedAt)),
        );
    } else {
      if (existing) {
        throw new PlatformAdminError(
          `El usuario "${input.username}" ya existe: usa --reset para darle una contraseña nueva.`,
        );
      }
      if (input.fullName === undefined) {
        throw new PlatformAdminError('Indica --full-name "<nombre>".');
      }
      [row] = await tx
        .insert(platformAdmin)
        .values({
          username: input.username,
          fullName: input.fullName,
          passwordHash,
          passwordExpiresAt: expires,
        })
        .returning(returning);
    }
    if (!row?.expiresAt) throw new PlatformAdminError('No se pudo guardar el admin de plataforma.');
    await recordPlatformEvent(tx, {
      action: input.reset ? 'platform.admin_reset' : 'platform.admin_created',
      platformAdminId: row.id,
      entityType: 'platform_admin',
      entityId: row.id,
      details: { username: input.username },
      reason: 'create-platform-admin (servidor)',
    });
    return { platformAdminId: row.id, temporaryPassword, expiresAt: row.expiresAt };
  });
}
