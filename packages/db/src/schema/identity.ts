import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  inet,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, updatedAt } from './columns.js';
import { branch, organization } from './tenancy.js';

// Los detalles de comportamiento (parámetros de argon2id, vida de tokens, bloqueos) los fija ADR-005.

export const userStatus = pgEnum('user_status', ['PENDING_PASSWORD_CHANGE', 'ACTIVE', 'DISABLED']);

// Conceptual: usuario. "user" es palabra reservada en PostgreSQL.
export const appUser = pgTable(
  'app_user',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    username: text().notNull(),
    fullName: text().notNull(),
    passwordHash: text().notNull(),
    status: userStatus().notNull().default('PENDING_PASSWORD_CHANGE'),
    failedLoginCount: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    lastLoginAt: timestamp({ withTimezone: true }),
    // Se incrementa al cambiar roles o permisos: invalida tokens emitidos antes (AUTH-09).
    permVersion: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('app_user_org_username_uq').on(t.organizationId, sql`lower(${t.username})`)],
);

// 2FA TOTP (AUTH-07). El secreto se guarda cifrado por la aplicación (AES-256-GCM), nunca en claro.
export const userMfa = pgTable('user_mfa', {
  userId: uuid()
    .primaryKey()
    .references(() => appUser.id),
  totpSecretEncrypted: bytea().notNull(),
  confirmedAt: timestamp({ withTimezone: true }),
  // Último paso TOTP aceptado: impide reutilizar el mismo código.
  lastUsedStep: bigint({ mode: 'bigint' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const userMfaRecoveryCode = pgTable(
  'user_mfa_recovery_code',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    codeHash: text().notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('user_mfa_recovery_code_user_idx').on(t.userId)],
);

// PIN de autorización (AUTH-10), distinto de la contraseña.
export const userPin = pgTable('user_pin', {
  userId: uuid()
    .primaryKey()
    .references(() => appUser.id),
  pinHash: text().notNull(),
  failedCount: integer().notNull().default(0),
  lockedUntil: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// Sesión = familia de refresh tokens (AUTH-04, AUTH-06). Revocarla invalida todos sus tokens.
export const authSession = pgTable(
  'auth_session',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    activeBranchId: uuid().references(() => branch.id),
    ip: inet(),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    absoluteExpiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedReason: text(),
  },
  (t) => [index('auth_session_user_idx').on(t.userId)],
);

export const refreshToken = pgTable(
  'refresh_token',
  {
    id: id(),
    sessionId: uuid()
      .notNull()
      .references(() => authSession.id),
    // SHA-256 del token opaco; el token en claro solo existe en la cookie del cliente.
    tokenHash: bytea().notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    // Al rotar se marca usado; presentar un token ya usado revoca la sesión entera (detección de reutilización).
    usedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('refresh_token_hash_uq').on(t.tokenHash),
    index('refresh_token_session_idx').on(t.sessionId),
  ],
);

// Intentos de login para el bloqueo progresivo y el aviso de intentos sospechosos (AUTH-02).
export const loginAttempt = pgTable(
  'login_attempt',
  {
    id: id(),
    organizationId: uuid().references(() => organization.id),
    usernameAttempted: text().notNull(),
    userId: uuid().references(() => appUser.id),
    ip: inet(),
    success: boolean().notNull(),
    reason: text(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('login_attempt_username_idx').on(sql`lower(${t.usernameAttempted})`, t.occurredAt),
    index('login_attempt_ip_idx').on(t.ip, t.occurredAt),
  ],
);

// Catálogo de permisos (RBAC-01). Las claves y su seed se fijan con ADR-006 en 0B.2.
export const permission = pgTable('permission', {
  key: text().primaryKey(),
  module: text().notNull(),
  description: text().notNull(),
});

export const role = pgTable(
  'role',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    name: text().notNull(),
    description: text(),
    // Roles del seed: se pueden editar, pero el sistema los reconoce (ej. el rol admin).
    isSystem: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('role_org_name_uq').on(t.organizationId, sql`lower(${t.name})`)],
);

export const rolePermission = pgTable(
  'role_permission',
  {
    roleId: uuid()
      .notNull()
      .references(() => role.id, { onDelete: 'cascade' }),
    permissionKey: text()
      .notNull()
      .references(() => permission.key),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

// Conceptual: usuario_rol_sucursal. Los permisos se evalúan por sucursal (RBAC-04).
export const userBranchRole = pgTable(
  'user_branch_role',
  {
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    roleId: uuid()
      .notNull()
      .references(() => role.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.branchId, t.roleId] }),
    index('user_branch_role_branch_idx').on(t.branchId),
  ],
);
