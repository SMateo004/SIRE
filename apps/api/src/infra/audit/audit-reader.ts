import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { appUser, auditEvent, type Database } from '@sisrep/db';
import { AUDIT_ACTIONS } from '@sisrep/shared';
import { and, asc, desc, eq, gte, inArray, lt, or, type SQL } from 'drizzle-orm';
import { DATABASE } from '../database/index.js';
import { PublicHttpError } from '../http/index.js';
import { AUDIT_ALLOWLISTS } from './allowlists.js';

import { redact } from './redact.js';

export interface AuditQuery {
  actorId?: string | undefined;
  action?: string | undefined;
  entityType?: string | undefined;
  entityId?: string | undefined;
  category?: 'domain' | 'security' | undefined;
  from?: string | undefined;
  to?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}
type Query = AuditQuery;

// Cursor: «instante|id» del último evento de la página, en base64url. Orden estable: (occurred_at, id)
// descendente. Un cursor que no se entiende es un error del cliente, no un «sin resultados».
function encodeCursor(occurredAt: Date, id: string): string {
  return Buffer.from(`${occurredAt.toISOString()}|${id}`).toString('base64url');
}
function decodeCursor(cursor: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime()) || !id || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new PublicHttpError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'INVALID_CURSOR',
      'El cursor no es válido.',
    );
  }
  return { at, id };
}

@Injectable()
export class AuditReader {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(orgId: string, query: Query) {
    const limit = query.limit ?? 50;
    const where: (SQL | undefined)[] = [eq(auditEvent.organizationId, orgId)];
    if (query.actorId) where.push(eq(auditEvent.actorUserId, query.actorId));
    if (query.action) where.push(eq(auditEvent.action, query.action));
    if (query.entityType) where.push(eq(auditEvent.entityType, query.entityType));
    if (query.entityId) where.push(eq(auditEvent.entityId, query.entityId));
    if (query.category) where.push(eq(auditEvent.category, query.category));
    if (query.from) where.push(gte(auditEvent.occurredAt, new Date(query.from)));
    if (query.to) where.push(lt(auditEvent.occurredAt, new Date(query.to)));
    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);
      where.push(
        or(
          lt(auditEvent.occurredAt, at),
          and(eq(auditEvent.occurredAt, at), lt(auditEvent.id, id)),
        ),
      );
    }
    const rows = await this.db
      .select()
      .from(auditEvent)
      .where(and(...where))
      .orderBy(desc(auditEvent.occurredAt), desc(auditEvent.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const ids = [
      ...new Set(
        page.flatMap((r) => [r.actorUserId, r.approverUserId]).filter((v): v is string => !!v),
      ),
    ];
    const people = ids.length
      ? await this.db
          .select({ id: appUser.id, username: appUser.username, fullName: appUser.fullName })
          .from(appUser)
          .where(and(eq(appUser.organizationId, orgId), inArray(appUser.id, ids)))
      : [];
    const byId = new Map(people.map((p) => [p.id, p]));
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id,
        occurredAt: r.occurredAt.toISOString(),
        category: r.category,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        actor: r.actorUserId ? (byId.get(r.actorUserId) ?? null) : null,
        approver: r.approverUserId ? (byId.get(r.approverUserId) ?? null) : null,
        branchId: r.branchId,
        reason: r.reason,
        requestId: r.requestId,
        // Sin IP ni navegador: no hacen falta para saber qué pasó y quién lo hizo.
        before: r.before == null ? null : redact(r.before),
        after: r.after == null ? null : redact(r.after),
      })),
      nextCursor: rows.length > limit && last ? encodeCursor(last.occurredAt, last.id) : null,
    };
  }

  async options(orgId: string) {
    const users = await this.db
      .select({ id: appUser.id, username: appUser.username, fullName: appUser.fullName })
      .from(appUser)
      .where(eq(appUser.organizationId, orgId))
      .orderBy(asc(appUser.username));
    const found = await this.db
      .selectDistinct({ entityType: auditEvent.entityType })
      .from(auditEvent)
      .where(eq(auditEvent.organizationId, orgId));
    return {
      actions: Object.entries(AUDIT_ACTIONS)
        .map(([action, category]) => ({ action, category }))
        .sort((a, b) => a.action.localeCompare(b.action)),
      entityTypes: [
        ...new Set([...Object.keys(AUDIT_ALLOWLISTS), ...found.map((f) => f.entityType)]),
      ].sort(),
      users,
    };
  }
}
