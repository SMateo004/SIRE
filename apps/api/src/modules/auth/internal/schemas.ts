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
