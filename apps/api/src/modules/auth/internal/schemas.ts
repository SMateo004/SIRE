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

// Por código, no por id: las rutas sobre la cuenta propia no reciben identificadores (ADR-006 §4).
export const activeBranchBody = z.strictObject({ branchCode: z.string().trim().min(1).max(32) });

// ADR-024. Las longitudes de la política se cuentan después de NFKC (en el servicio); aquí solo un
// tope para no procesar textos enormes (el cuerpo entero ya está limitado a 8 KB).
const passwordInput = z.string().min(1).max(1024);
export const changePasswordBody = z.strictObject({
  currentPassword: passwordInput,
  newPassword: passwordInput,
});
export type ChangePasswordBody = z.infer<typeof changePasswordBody>;

export const reauthBody = z.strictObject({ currentPassword: passwordInput });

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
  // De quién es el token (ADR-039): usuario de una tienda o admin de la plataforma.
  kind: z.enum(['store', 'platform']),
});

export const meResponse = z.object({
  user: z.object({ id: z.uuid(), username: z.string(), status: z.string() }),
  organizationId: z.uuid(),
  sessionId: z.uuid(),
  activeBranchId: z.uuid().nullable(),
  accessibleBranchIds: z.array(z.uuid()),
  scope: z.enum(TOKEN_SCOPES),
  // Para que la web muestre lo que se puede hacer. Quien hace cumplir los permisos es la API
  // (ADR-005): esta lista solo ordena la interfaz. Los de sucursal, en la sucursal activa.
  branches: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
  permissions: z.array(z.string()),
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

// ADR-020 y ADR-025. El TOTP son 6 dígitos; el código de recuperación, 16 caracteres con guiones o
// espacios opcionales.
const totpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/);
export const mfaCodeBody = z.strictObject({ code: totpCode });
export const mfaVerifyBody = z.union([
  z.strictObject({ code: totpCode }),
  z.strictObject({ recoveryCode: z.string().trim().min(16).max(24) }),
]);
export const mfaEnrollResponse = z.object({ otpauthUri: z.string() });
export const mfaConfirmResponse = tokenResponse.extend({ recoveryCodes: z.array(z.string()) });
export const recoveryCodesResponse = z.object({ recoveryCodes: z.array(z.string()) });
export const userIdParams = z.strictObject({ id: z.uuid() });
