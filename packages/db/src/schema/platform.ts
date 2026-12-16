import {
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, createdAt, id } from './columns.js';
import { appUser } from './identity.js';
import { platformAdmin } from './platform-identity.js';
import { branch, organization } from './tenancy.js';

export const auditCategory = pgEnum('audit_category', ['domain', 'security']);

// Conceptual: auditoria. Solo inserción, escrita en la misma transacción que la mutación (ADR-007).
// before/after contienen solo los campos de la lista permitida de cada entidad: nunca secretos.
export const auditEvent = pgTable(
  'audit_event',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid().references(() => branch.id),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid().references(() => appUser.id),
    approverUserId: uuid().references(() => appUser.id),
    // Quién de la plataforma actuó, directo o en una sesión de soporte (ADR-039).
    platformAdminId: uuid().references(() => platformAdmin.id),
    category: auditCategory().notNull(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text().notNull(),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    requestId: text(),
    ip: inet(),
    userAgent: text(),
  },
  (t) => [
    index('audit_event_org_time_idx').on(t.organizationId, t.occurredAt.desc()),
    index('audit_event_entity_idx').on(t.entityType, t.entityId),
    index('audit_event_actor_idx').on(t.actorUserId, t.occurredAt),
  ],
);

export const idempotencyStatus = pgEnum('idempotency_status', ['IN_PROGRESS', 'COMPLETED']);

// IDEM-01: misma clave y mismo cuerpo → misma respuesta, sin volver a ejecutar.
export const idempotencyKey = pgTable(
  'idempotency_key',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    key: uuid().notNull(),
    route: text().notNull(),
    requestHash: bytea().notNull(),
    status: idempotencyStatus().notNull().default('IN_PROGRESS'),
    responseStatus: integer(),
    responseBody: jsonb(),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId, t.key] }),
    index('idempotency_key_expires_idx').on(t.expiresAt),
  ],
);

// Bandeja interna (NOTIF-01): dirigida a un usuario, a una sucursal o, sin ambos, a los administradores.
export const notification = pgTable(
  'notification',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    recipientUserId: uuid().references(() => appUser.id),
    branchId: uuid().references(() => branch.id),
    type: text().notNull(),
    payload: jsonb().notNull(),
    createdAt: createdAt(),
    readAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('notification_recipient_idx').on(t.recipientUserId, t.readAt),
    index('notification_branch_idx').on(t.branchId, t.readAt),
  ],
);
