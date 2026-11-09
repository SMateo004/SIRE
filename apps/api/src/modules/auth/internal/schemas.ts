import { TOKEN_SCOPES } from '@sisrep/shared';
import { z } from 'zod';

// Máximo de 128 en la contraseña (ADR-005 §6): también evita hashear cuerpos enormes.
export const loginBody = z.strictObject({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
  organization: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/)
    .optional(),
});
export type LoginBody = z.infer<typeof loginBody>;

export const activeBranchBody = z.strictObject({ branchId: z.uuid() });

// ADR-024. Las longitudes de la política se cuentan después de NFKC (en el servicio); aquí solo un
// tope para no procesar textos enormes (el cuerpo entero ya está limitado a 8 KB).
const passwordInput = z.string().min(1).max(1024);
export const changePasswordBody = z.strictObject({
  currentPassword: passwordInput,
  newPassword: passwordInput,
});
export type ChangePasswordBody = z.infer<typeof changePasswordBody>;

export const passwordResetBody = z.strictObject({ actorPassword: passwordInput });
export const passwordResetParams = z.strictObject({ id: z.uuid() });
export const passwordResetResponse = z.object({
  temporaryPassword: z.string(),
  expiresAt: z.string(),
});

export const tokenResponse = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int(),
  scope: z.enum(TOKEN_SCOPES),
});

export const meResponse = z.object({
  user: z.object({ id: z.uuid(), username: z.string(), status: z.string() }),
  organizationId: z.uuid(),
  sessionId: z.uuid(),
  activeBranchId: z.uuid().nullable(),
  accessibleBranchIds: z.array(z.uuid()),
  scope: z.enum(TOKEN_SCOPES),
});

export const sessionsResponse = z.object({
  sessions: z.array(
    z.object({
      id: z.uuid(),
      current: z.boolean(),
      createdAt: z.string(),
      lastSeenAt: z.string(),
      ip: z.string().nullable(),
      userAgent: z.string().nullable(),
      activeBranchId: z.uuid().nullable(),
    }),
  ),
});
