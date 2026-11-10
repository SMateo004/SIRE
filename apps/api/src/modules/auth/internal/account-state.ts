import {
  appUser,
  branch,
  type Database,
  role,
  type Transaction,
  userMfa,
  userRoleAssignment,
} from '@sisrep/db';
import { ADMIN_ROLE_KEY, type TokenScope } from '@sisrep/shared';
import { and, eq, sql } from 'drizzle-orm';

type Executor = Database | Transaction;

export interface AccountState {
  id: string;
  organizationId: string;
  username: string;
  status: 'PENDING_PASSWORD_CHANGE' | 'ACTIVE' | 'DISABLED';
  permVersion: number;
  isAdmin: boolean;
  mfaConfirmed: boolean;
}

export async function loadAccountState(db: Executor, userId: string): Promise<AccountState | null> {
  const [row] = await db
    .select({
      id: appUser.id,
      organizationId: appUser.organizationId,
      username: appUser.username,
      status: appUser.status,
      permVersion: appUser.permVersion,
      isAdmin: sql<boolean>`exists (
        select 1 from ${userRoleAssignment}
        join ${role} on ${role.id} = ${userRoleAssignment.roleId}
        where ${userRoleAssignment.userId} = ${appUser.id} and ${role.systemKey} = ${ADMIN_ROLE_KEY}
      )`,
      mfaConfirmed: sql<boolean>`${userMfa.confirmedAt} is not null`,
    })
    .from(appUser)
    .leftJoin(userMfa, eq(userMfa.userId, appUser.id))
    .where(eq(appUser.id, userId));
  return row ?? null;
}

// ADR-005 §1. El cambio de contraseña va primero; con 2FA confirmado, el desafío hasta que la sesión
// verifique un TOTP (o un código de recuperación); un ADMIN sin 2FA solo puede enrolarlo.
export function scopeFor(account: AccountState, sessionMfaVerified = false): TokenScope {
  if (account.status === 'PENDING_PASSWORD_CHANGE') return 'password_change';
  if (account.mfaConfirmed && !sessionMfaVerified) return 'mfa_verify';
  if (account.isAdmin && !account.mfaConfirmed) return 'mfa_enroll';
  return 'full';
}

// Sucursales activas en las que el usuario tiene algún rol: todas si tiene un rol de organización.
export async function accessibleBranchIds(db: Executor, account: AccountState): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: branch.id })
    .from(branch)
    .innerJoin(
      userRoleAssignment,
      and(
        eq(userRoleAssignment.userId, account.id),
        sql`(${userRoleAssignment.branchId} is null or ${userRoleAssignment.branchId} = ${branch.id})`,
      ),
    )
    .where(and(eq(branch.organizationId, account.organizationId), eq(branch.active, true)));
  return rows.map((r) => r.id).sort();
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
    .innerJoin(
      userRoleAssignment,
      and(
        eq(userRoleAssignment.userId, account.id),
        sql`(${userRoleAssignment.branchId} is null or ${userRoleAssignment.branchId} = ${branch.id})`,
      ),
    )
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
