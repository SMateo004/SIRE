import { auditEvent, type Transaction } from '@sisrep/db';
import { type AuditAction, auditCategoryOf } from '@sisrep/shared';
import type { AuditEntityType } from './allowlists.js';
import { type AuditSnapshot, serializeAuditSnapshot } from './serialize.js';

// ADR-021 §3. actorUserId es nulo solo en comandos de servidor y procesos del sistema.
export interface AuditContext {
  organizationId: string;
  actorUserId: string | null;
  requestId: string | null;
  ip: string | null;
  userAgent: string | null;
  branchId?: string | null;
}

export interface AuditEventInput {
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  before?: AuditSnapshot | null;
  after?: AuditSnapshot | null;
  reason?: string | null;
  approverUserId?: string | null;
  // Si el evento es de una sucursal distinta de la del contexto.
  branchId?: string | null;
}

// Contexto de un comando de servidor (create-admin, reset-mfa, unlock-user…): sin actor ni IP.
export function systemAuditContext(organizationId: string, source: string): AuditContext {
  return {
    organizationId,
    actorUserId: null,
    requestId: `cli:${source}`,
    ip: null,
    userAgent: null,
  };
}

// El único punto que inserta en audit_event (ADR-021 §1; la regla de lint lo impone). Exige la
// transacción de la mutación: si esta hace rollback, el evento también.
export async function recordAuditEvent(
  tx: Transaction,
  event: AuditEventInput,
  context: AuditContext,
): Promise<void> {
  await tx.insert(auditEvent).values({
    organizationId: context.organizationId,
    branchId: event.branchId ?? context.branchId ?? null,
    actorUserId: context.actorUserId,
    approverUserId: event.approverUserId ?? null,
    category: auditCategoryOf(event.action),
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    before: serializeAuditSnapshot(event.entityType, event.before),
    after: serializeAuditSnapshot(event.entityType, event.after),
    reason: event.reason ?? null,
    requestId: context.requestId,
    ip: context.ip,
    userAgent: context.userAgent,
  });
}
