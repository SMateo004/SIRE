import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

// Auditoría (OLEADA 3). La API ya quita costos, márgenes y secretos del detalle.

const person = z.object({ id: z.string(), username: z.string(), fullName: z.string() });
const category = z.enum(['domain', 'security']);

const event = z.object({
  id: z.string(),
  occurredAt: z.string(),
  category,
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  actor: person.nullable(),
  approver: person.nullable(),
  branchId: z.string().nullable(),
  reason: z.string().nullable(),
  requestId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
});
export type AuditEvent = z.infer<typeof event>;

const page = z.object({ items: z.array(event), nextCursor: z.string().nullable() });
export type AuditPage = z.infer<typeof page>;

const options = z.object({
  actions: z.array(z.object({ action: z.string(), category })),
  entityTypes: z.array(z.string()),
  users: z.array(person),
});
export type AuditOptions = z.infer<typeof options>;

export interface AuditFilters {
  actorId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  /** Fecha local (AAAA-MM-DD) de Bolivia: desde el inicio de ese día. */
  from?: string;
  /** Fecha local (AAAA-MM-DD) de Bolivia: hasta el final de ese día. */
  to?: string;
}

const BOLIVIA = '-04:00';
const nextDay = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export function auditQuery(filters: AuditFilters, cursor?: string | null): string {
  const q = new URLSearchParams();
  if (filters.actorId) q.set('actorId', filters.actorId);
  if (filters.action) q.set('action', filters.action);
  if (filters.entityType) q.set('entityType', filters.entityType);
  if (filters.entityId?.trim()) q.set('entityId', filters.entityId.trim());
  if (filters.from) q.set('from', `${filters.from}T00:00:00${BOLIVIA}`);
  // «Hasta» incluye todo ese día: la API toma el límite superior como exclusivo.
  if (filters.to) q.set('to', `${nextDay(filters.to)}T00:00:00${BOLIVIA}`);
  if (cursor) q.set('cursor', cursor);
  q.set('limit', '50');
  return q.toString();
}

export const fetchAudit = (filters: AuditFilters, cursor?: string | null) =>
  authedRequest(`/auditoria?${auditQuery(filters, cursor)}`, { schema: page });
export const fetchAuditOptions = () => authedRequest('/auditoria/options', { schema: options });
