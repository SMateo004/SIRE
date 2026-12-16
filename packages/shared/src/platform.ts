import { z } from 'zod';

// Contratos de /api/v1/plataforma (ADR-039). Los usa la API y los puede usar la web.

export const ORGANIZATION_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export const DEFAULT_BUSINESS_TYPE = 'AUTOPARTS';

export const storeSlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/, 'minúsculas, números y guiones (2 a 40)');
const username = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9._-]{3,32}$/,
    'de 3 a 32 caracteres: letras, números, punto, guion o guion bajo',
  );
const name = z.string().trim().min(1).max(120);
const businessType = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'mayúsculas, números y guion bajo (2 a 40)');
const reason = z.string().trim().min(3, 'El motivo es obligatorio').max(500);
const branchCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,16}$/, 'de 1 a 16 letras, números, guion o guion bajo');

export const storeParams = z.strictObject({ storeId: z.uuid() });
export const branchParams = z.strictObject({ storeId: z.uuid(), branchId: z.uuid() });
export const storeUserParams = z.strictObject({ storeId: z.uuid(), id: z.uuid() });
export const storeAssignmentParams = z.strictObject({
  storeId: z.uuid(),
  id: z.uuid(),
  assignmentId: z.uuid(),
});
export const reasonBody = z.strictObject({ reason });

export const createStoreBody = z.strictObject({
  name,
  slug: storeSlug,
  businessType: businessType.optional(),
  centralBranchName: name.optional(),
  admin: z.strictObject({ username, fullName: name }),
});
export const updateStoreBody = z
  .strictObject({
    name: name.optional(),
    slug: storeSlug.optional(),
    businessType: businessType.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'No hay nada que cambiar');

export const storeView = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(ORGANIZATION_STATUSES),
  businessType: z.string(),
  createdAt: z.string(),
  branchCount: z.number().int(),
  userCount: z.number().int(),
});
export const storesResponse = z.object({ items: z.array(storeView) });
export const createdStoreResponse = z.object({
  store: storeView,
  admin: z.object({ id: z.uuid(), username: z.string() }),
  temporaryPassword: z.string(),
  expiresAt: z.string(),
});

export const createBranchBody = z.strictObject({ code: branchCode, name });
export const updateBranchBody = z
  .strictObject({ code: branchCode.optional(), name: name.optional() })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'No hay nada que cambiar');
export const branchView = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  isCentral: z.boolean(),
  active: z.boolean(),
});
export const branchesResponse = z.object({ items: z.array(branchView) });

export const supportResponse = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int(),
  scope: z.literal('full'),
  kind: z.literal('store'),
  store: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
});

export const platformAuditQuery = z.strictObject({
  organizationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.uuid().optional(),
});
export const platformAuditResponse = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      occurredAt: z.string(),
      action: z.string(),
      entityType: z.string(),
      entityId: z.string(),
      reason: z.string().nullable(),
      details: z.record(z.string(), z.unknown()).nullable(),
      admin: z.object({ id: z.uuid(), username: z.string() }).nullable(),
      store: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }).nullable(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
});

export const platformMeResponse = z.object({
  user: z.object({ id: z.uuid(), username: z.string(), fullName: z.string(), status: z.string() }),
  sessionId: z.uuid(),
  scope: z.enum(['password_change', 'mfa_enroll', 'mfa_verify', 'full']),
});

export type CreateStoreBody = z.infer<typeof createStoreBody>;
export type StoreView = z.infer<typeof storeView>;
export type BranchView = z.infer<typeof branchView>;
