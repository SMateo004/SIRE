import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  inet,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, updatedAt } from './columns.js';
import { platformAdmin } from './platform-identity.js';
import { branch, organization } from './tenancy.js';

// Los detalles de comportamiento (parámetros de argon2id, vida de tokens, bloqueos) los fija ADR-005.

export const userStatus = pgEnum('user_status', ['PENDING_PASSWORD_CHANGE', 'ACTIVE', 'DISABLED']);

// ADR-006 §1 y §4: alcance de un rol y de un permiso. Mismos valores que ACCESS_SCOPES de @sisrep/shared.
export const accessScope = pgEnum('access_scope', ['ORGANIZATION', 'BRANCH']);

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
    // Vencimiento de la contraseña temporal (ADR-024 §3). Solo con estado PENDING_PASSWORD_CHANGE.
    passwordExpiresAt: timestamp({ withTimezone: true }),
    lastLoginAt: timestamp({ withTimezone: true }),
    // Se incrementa al cambiar roles o permisos: invalida tokens emitidos antes (AUTH-09).
    permVersion: integer().notNull().default(1),
    // Usuario de soporte de la plataforma en esta tienda (ADR-039): no inicia sesión con contraseña,
    // la tienda no lo ve ni lo cambia, y no cuenta como administrador.
    isSupport: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('app_user_org_username_uq').on(t.organizationId, sql`lower(${t.username})`),
    uniqueIndex('app_user_one_support_uq')
      .on(t.organizationId)
      .where(sql`${t.isSupport}`),
  ],
);

// 2FA TOTP (AUTH-07). El secreto se guarda cifrado por la aplicación (AES-256-GCM), nunca en claro.
export const userMfa = pgTable('user_mfa', {
  userId: uuid()
    .primaryKey()
    .references(() => appUser.id),
  totpSecretEncrypted: bytea().notNull(),
  // Sesión que emitió este secreto: solo ella puede confirmarlo (ADR-031).
  enrollSessionId: uuid().references((): AnyPgColumn => authSession.id),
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
    // HMAC-SHA256 del código con la llave key_id (ADR-025 §1), en hex. Nunca el código.
    codeHash: text().notNull(),
    keyId: text().notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('user_mfa_recovery_code_user_idx').on(t.userId),
    // La verificación busca por igualdad, acotada por usuario (ADR-025 §1).
    uniqueIndex('user_mfa_recovery_code_user_hash_uq').on(t.userId, t.codeHash),
  ],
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
    // Sesión abierta en una estación registrada (ADR-018 §2): fija la sucursal, no firma ventas.
    workstationId: uuid().references(() => workstation.id),
    ip: inet(),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    absoluteExpiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedReason: text(),
    // Último TOTP verificado en esta sesión: el paso reciente de ADR-025 §2.
    mfaVerifiedAt: timestamp({ withTimezone: true }),
    // Última contraseña verificada en esta sesión: el paso reciente para enrolar el 2FA (ADR-031).
    passwordVerifiedAt: timestamp({ withTimezone: true }),
    // Sesión abierta al cambiar una contraseña temporal: la única que puede enrolar a un ADMIN sin 2FA
    // (ADR-031).
    temporaryPasswordChangedAt: timestamp({ withTimezone: true }),
    // Sesión de soporte: quién de la plataforma la abrió y por qué (ADR-039).
    platformAdminId: uuid().references(() => platformAdmin.id),
    supportReason: text(),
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

// Intentos de código del 2FA (TOTP y códigos de recuperación), aparte del login por contraseña
// (R-04): un login por contraseña no reinicia este contador. Solo un 2FA correcto o unlock-user lo
// hacen. session_id es nulo en la fila UNLOCKED de unlock-user.
export const mfaAttempt = pgTable(
  'mfa_attempt',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    sessionId: uuid().references(() => authSession.id),
    ip: inet(),
    // LOGIN, ENROLL, STEP_UP, REGENERATE o UNLOCK.
    purpose: text().notNull(),
    // TOTP o RECOVERY_CODE; nulo en UNLOCK.
    kind: text(),
    success: boolean().notNull(),
    reason: text().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('mfa_attempt_user_idx').on(t.userId, t.occurredAt),
    index('mfa_attempt_session_idx').on(t.sessionId),
  ],
);

// Catálogo de permisos (RBAC-01, ADR-006 §5). Lo siembra la migración 0003 desde PERMISSIONS de
// @sisrep/shared; un test compara las dos listas.
export const permission = pgTable('permission', {
  key: text().primaryKey(),
  module: text().notNull(),
  scope: accessScope().notNull(),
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
    // ORGANIZATION: vale en todas las sucursales. BRANCH: se asigna por sucursal (ADR-006 §1).
    scope: accessScope().notNull(),
    // Clave estable de los roles del sistema ('ADMIN'). El nombre se puede editar; la clave no (ADR-006 §2).
    systemKey: text(),
    // Sembrado con permisos que el dueño todavía no confirmó (E-28); el admin lo puede editar.
    provisional: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('role_org_name_uq').on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex('role_org_system_key_uq').on(t.organizationId, t.systemKey),
    // Por ahora el único rol del sistema es ADMIN, y siempre es de organización (ADR-006 §2).
    check('role_system_key_check', sql`${t.systemKey} is null or ${t.systemKey} = 'ADMIN'`),
    check('role_admin_scope_check', sql`${t.systemKey} is null or ${t.scope} = 'ORGANIZATION'`),
  ],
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

// Conceptual: usuario_rol_sucursal (ADR-006 §1). Rol ORGANIZATION → branch_id nulo; rol BRANCH →
// branch_id obligatorio. Lo garantiza el trigger user_role_assignment_check (migración 0003).
export const userRoleAssignment = pgTable(
  'user_role_assignment',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    roleId: uuid()
      .notNull()
      .references(() => role.id),
    branchId: uuid().references(() => branch.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique('user_role_assignment_uq').on(t.userId, t.roleId, t.branchId).nullsNotDistinct(),
    index('user_role_assignment_user_idx').on(t.userId),
    index('user_role_assignment_branch_idx').on(t.branchId),
  ],
);

// Conceptual: estacion (ADR-018 §1). PC registrada por el admin; su token viaja en una cookie y
// aquí se guarda solo el hash. Volver a registrarla reemplaza el hash.
export const workstation = pgTable(
  'workstation',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    tokenHash: bytea(),
    registeredBy: uuid()
      .notNull()
      .references(() => appUser.id),
    registeredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    lastSeenAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('workstation_branch_name_uq').on(t.branchId, sql`lower(${t.name})`),
    uniqueIndex('workstation_token_hash_uq').on(t.tokenHash),
  ],
);

// Usuarios que pueden confirmar con PIN en cada estación (ADR-018 §5).
export const workstationUser = pgTable(
  'workstation_user',
  {
    workstationId: uuid()
      .notNull()
      .references(() => workstation.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workstationId, t.userId] }),
    index('workstation_user_user_idx').on(t.userId),
  ],
);
