import {
  appUser,
  branch,
  type Database,
  organization,
  role,
  rolePermission,
  type Transaction,
  userMfa,
  userRoleAssignment,
} from '@sisrep/db';
import { ADMIN_ROLE_KEY, PERMISSIONS, type TokenScope } from '@sisrep/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';

type Executor = Database | Transaction;

export interface AccountState {
  id: string;
  organizationId: string;
  username: string;
  status: 'PENDING_PASSWORD_CHANGE' | 'ACTIVE' | 'DISABLED';
  permVersion: number;
  isAdmin: boolean;
  mfaConfirmed: boolean;
  // Usuario de soporte de la plataforma (ADR-039).
  isSupport: boolean;
  organizationStatus: 'ACTIVE' | 'SUSPENDED';
  organizationSlug: string;
}

export async function loadAccountState(db: Executor, userId: string): Promise<AccountState | null> {
  const [row] = await db
    .select({
      id: appUser.id,
      organizationId: appUser.organizationId,
      username: appUser.username,
      status: appUser.status,
      permVersion: appUser.permVersion,
      isSupport: appUser.isSupport,
      organizationStatus: organization.status,
      organizationSlug: organization.slug,
      isAdmin: sql<boolean>`exists (
        select 1 from ${userRoleAssignment}
        join ${role} on ${role.id} = ${userRoleAssignment.roleId}
        where ${userRoleAssignment.userId} = ${appUser.id} and ${role.systemKey} = ${ADMIN_ROLE_KEY}
      )`,
      mfaConfirmed: sql<boolean>`${userMfa.confirmedAt} is not null`,
    })
    .from(appUser)
    .innerJoin(organization, eq(organization.id, appUser.organizationId))
    .leftJoin(userMfa, eq(userMfa.userId, appUser.id))
    .where(eq(appUser.id, userId));
  return row ?? null;
}

// ADR-005 §1. El cambio de contraseña va primero; con 2FA confirmado, el desafío hasta que la sesión
// verifique un TOTP (o un código de recuperación); un ADMIN sin 2FA solo puede enrolarlo.
export function scopeFor(account: AccountState, sessionMfaVerified = false): TokenScope {
  // El soporte ya pasó el 2FA de plataforma: no tiene contraseña ni 2FA propios.
  if (account.isSupport) return 'full';
  if (account.status === 'PENDING_PASSWORD_CHANGE') return 'password_change';
  if (account.mfaConfirmed && !sessionMfaVerified) return 'mfa_verify';
  if (account.isAdmin && !account.mfaConfirmed) return 'mfa_enroll';
  return 'full';
}

const BRANCH_SCOPED_KEYS = PERMISSIONS.filter((p) => p.scope === 'BRANCH').map((p) => p.key);

// Una asignación abre una sucursal si es de esa sucursal, o si es de organización y el rol trae algún
// permiso de sucursal (ADMIN). Un rol de organización solo con permisos de organización (Consulta de
// catálogo, Clientes) no abre sucursales: si no, el Vendedor perdería su sucursal activa al iniciar
// sesión (2026-11-19).
const opensBranch = sql`(${userRoleAssignment.branchId} = ${branch.id} or (
  ${userRoleAssignment.branchId} is null and exists (
    select 1 from ${rolePermission}
    where ${rolePermission.roleId} = ${userRoleAssignment.roleId}
      and ${inArray(rolePermission.permissionKey, BRANCH_SCOPED_KEYS)}
  )
))`;

// Sucursales activas en las que el usuario tiene algún rol que las abre (ver opensBranch).
export async function accessibleBranchIds(db: Executor, account: AccountState): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: branch.id })
    .from(branch)
    .innerJoin(userRoleAssignment, and(eq(userRoleAssignment.userId, account.id), opensBranch))
    .where(and(eq(branch.organizationId, account.organizationId), eq(branch.active, true)));
  return rows.map((r) => r.id).sort();
}

/** Las mismas sucursales que accessibleBranchIds, con código y nombre, ordenadas por nombre. */
export async function accessibleBranches(
  db: Executor,
  account: AccountState,
): Promise<{ id: string; code: string; name: string }[]> {
  return db
    .selectDistinct({ id: branch.id, code: branch.code, name: branch.name })
    .from(branch)
    .innerJoin(userRoleAssignment, and(eq(userRoleAssignment.userId, account.id), opensBranch))
    .where(and(eq(branch.organizationId, account.organizationId), eq(branch.active, true)))
    .orderBy(branch.name, branch.id);
}

// La sucursal activa accesible con ese código, o null: una ajena y una inexistente dan lo mismo.
export async function accessibleBranchIdByCode(
  db: Executor,
  account: AccountState,
  code: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: branch.id })
    .from(branch)
    .innerJoin(userRoleAssignment, and(eq(userRoleAssignment.userId, account.id), opensBranch))
    .where(
      and(
        eq(branch.organizationId, account.organizationId),
        eq(branch.active, true),
        eq(branch.code, code),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

// Sucursal activa al iniciar sesión: la única accesible, o ninguna (la web le pide elegir).
export async function defaultBranchId(db: Executor, account: AccountState): Promise<string | null> {
  const ids = await accessibleBranchIds(db, account);
  return ids.length === 1 ? ids[0]! : null;
}
