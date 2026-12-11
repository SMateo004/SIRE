import { AUDIT_CATEGORIES } from '@sisrep/shared';
import { z } from 'zod';

const iso = z.iso.datetime({ offset: true, message: 'Fecha y hora con zona (ISO 8601)' });

export const listQuery = z.strictObject({
  actorId: z.uuid().optional(),
  action: z.string().trim().min(1).max(80).optional(),
  entityType: z.string().trim().min(1).max(60).optional(),
  entityId: z.string().trim().min(1).max(80).optional(),
  category: z.enum(AUDIT_CATEGORIES).optional(),
  // Desde (inclusive) y hasta (exclusive), con zona.
  from: iso.optional(),
  to: iso.optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/, 'limit entero de 1 a 200')
    .transform(Number)
    .refine((n) => n >= 1 && n <= 200, 'limit entero de 1 a 200')
    .optional(),
  // Cursor opaco que devolvió la página anterior (orden: más nuevo primero).
  cursor: z.string().min(1).max(200).optional(),
});

const person = z.object({ id: z.string(), username: z.string(), fullName: z.string() });

export const eventView = z.object({
  id: z.string(),
  occurredAt: z.string(),
  category: z.enum(AUDIT_CATEGORIES),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  actor: person.nullable(),
  approver: person.nullable(),
  branchId: z.string().nullable(),
  reason: z.string().nullable(),
  requestId: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
});

export const listResponse = z.object({
  items: z.array(eventView),
  nextCursor: z.string().nullable(),
});

export const optionsResponse = z.object({
  actions: z.array(z.object({ action: z.string(), category: z.enum(AUDIT_CATEGORIES) })),
  entityTypes: z.array(z.string()),
  users: z.array(person),
});
