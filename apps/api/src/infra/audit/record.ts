import { auditEvent, platformAuditEvent, type Transaction } from '@sisrep/db';
import { type AuditAction, auditCategoryOf, type PlatformAuditAction } from '@sisrep/shared';
import { requestContext } from '../http/index.js';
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
  // Admin de plataforma detrás del cambio (ADR-039); si no se indica, el de la petición.
  platformAdminId?: string | null;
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
  const platformAdminId =
    context.platformAdminId ?? requestContext.current()?.platformAdminId ?? null;
  await tx.insert(auditEvent).values({
    platformAdminId,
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
  // Copia para la auditoría de plataforma: qué se hizo y sobre qué tienda, sin before/after.
  if (platformAdminId) {
    await tx.insert(platformAuditEvent).values({
      platformAdminId,
      organizationId: context.organizationId,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      reason: event.reason ?? null,
      requestId: context.requestId,
      ip: context.ip,
      userAgent: context.userAgent,
    });
  }
}

export interface PlatformAuditInput {
  action: PlatformAuditAction;
  platformAdminId: string | null;
  organizationId?: string | null;
  entityType: string;
  entityId: string;
  // Nunca secretos: solo nombres, métodos y rutas.
  details?: { username?: string; method?: string; route?: string } | null;
  reason?: string | null;
}

// Eventos del admin de plataforma que no son de una tienda (su propia cuenta, el soporte).
export async function recordPlatformEvent(
  tx: Pick<Transaction, 'insert'>,
  event: PlatformAuditInput,
): Promise<void> {
  const store = requestContext.current();
  await tx.insert(platformAuditEvent).values({
    platformAdminId: event.platformAdminId,
    organizationId: event.organizationId ?? null,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    details: event.details ?? null,
    reason: event.reason ?? null,
    requestId: store?.requestId ?? 'cli',
    ip: store?.ip ?? null,
    userAgent: store?.userAgent ?? null,
  });
}
