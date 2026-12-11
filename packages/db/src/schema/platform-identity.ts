import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, updatedAt } from './columns.js';
import { organization } from './tenancy.js';

// Identidad de plataforma (ADR-039): quien alquila el sistema a las tiendas. Va aparte de app_user:
// ninguna fila de aquí pertenece a una organización, y un token de plataforma no sirve en las rutas de
// tienda ni al revés.

export const platformAdminStatus = pgEnum('platform_admin_status', [
  'PENDING_PASSWORD_CHANGE',
  'ACTIVE',
  'DISABLED',
]);

export const platformAdmin = pgTable(
  'platform_admin',
  {
    id: id(),
    username: text().notNull(),
    fullName: text().notNull(),
    passwordHash: text().notNull(),
    status: platformAdminStatus().notNull().default('PENDING_PASSWORD_CHANGE'),
    passwordExpiresAt: timestamp({ withTimezone: true }),
    lastLoginAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('platform_admin_username_uq').on(sql`lower(${t.username})`)],
);

// 2FA TOTP obligatorio. El secreto va cifrado, como el de los usuarios de tienda (ADR-020).
export const platformAdminMfa = pgTable('platform_admin_mfa', {
  platformAdminId: uuid()
    .primaryKey()
    .references(() => platformAdmin.id),
  totpSecretEncrypted: bytea().notNull(),
  // Sesión que emitió este secreto: solo ella puede confirmarlo (ADR-031).
  enrollSessionId: uuid(),
  confirmedAt: timestamp({ withTimezone: true }),
  lastUsedStep: bigint({ mode: 'bigint' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const platformRecoveryCode = pgTable(
  'platform_recovery_code',
  {
    id: id(),
    platformAdminId: uuid()
      .notNull()
      .references(() => platformAdmin.id),
    codeHash: text().notNull(),
    keyId: text().notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('platform_recovery_code_uq').on(t.platformAdminId, t.codeHash)],
);

export const platformSession = pgTable(
  'platform_session',
  {
    id: id(),
    platformAdminId: uuid()
      .notNull()
      .references(() => platformAdmin.id),
    ip: inet(),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    absoluteExpiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedReason: text(),
    mfaVerifiedAt: timestamp({ withTimezone: true }),
    // Sesión abierta al cambiar una contraseña temporal: la única que puede enrolar el 2FA (ADR-031).
    temporaryPasswordChangedAt: timestamp({ withTimezone: true }),
    // Códigos del 2FA fallados en esta sesión: al llegar al tope, la sesión parcial se revoca.
    mfaFailures: integer().notNull().default(0),
  },
  (t) => [index('platform_session_admin_idx').on(t.platformAdminId)],
);

export const platformRefreshToken = pgTable(
  'platform_refresh_token',
  {
    id: id(),
    sessionId: uuid()
      .notNull()
      .references(() => platformSession.id),
    tokenHash: bytea().notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('platform_refresh_token_hash_uq').on(t.tokenHash),
    index('platform_refresh_token_session_idx').on(t.sessionId),
  ],
);

// Auditoría de plataforma: quién hizo qué sobre qué tienda. Solo inserción, sin secretos ni valores.
export const platformAuditEvent = pgTable(
  'platform_audit_event',
  {
    id: id(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    platformAdminId: uuid().references(() => platformAdmin.id),
    organizationId: uuid().references(() => organization.id),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text().notNull(),
    details: jsonb(),
    reason: text(),
    requestId: text(),
    ip: inet(),
    userAgent: text(),
  },
  (t) => [
    index('platform_audit_event_time_idx').on(t.occurredAt.desc(), t.id.desc()),
    index('platform_audit_event_org_idx').on(t.organizationId, t.occurredAt.desc()),
  ],
);
