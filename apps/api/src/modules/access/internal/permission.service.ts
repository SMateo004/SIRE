import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { branch, type Database, role, rolePermission, userRoleAssignment } from '@sisrep/db';
import type { PermissionKey } from '@sisrep/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { isBranchScoped } from './permission-scope.js';

export interface PermissionSubject {
  id: string;
  organizationId: string;
}

interface EffectivePermissions {
  byKey: Map<string, { organization: boolean; branches: Set<string> }>;
  organizationBranches: Set<string>;
}

// ADR-006 §3: permisos efectivos. Los de los roles de organización del usuario, más los de sus roles
// de sucursal en la sucursal indicada. Sin sucursal, solo cuentan los roles de organización.
@Injectable()
export class PermissionService {
  // Una consulta por petición: AuthGuard crea un objeto de cuenta nuevo en cada una, y cuando la
  // petición termina el objeto y su entrada desaparecen.
  private readonly loaded = new WeakMap<PermissionSubject, Promise<EffectivePermissions>>();

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async has(
    subject: PermissionSubject,
    key: PermissionKey,
    branchId: string | null = null,
  ): Promise<boolean> {
    const { byKey, organizationBranches } = await this.effective(subject);
    const entry = byKey.get(key);
    if (!entry) return false;
    if (branchId === null) return entry.organization;
    // Un rol de organización vale en sus sucursales, nunca en las de otra organización.
    if (!organizationBranches.has(branchId)) return false;
    return entry.organization || entry.branches.has(branchId);
  }

  // Para recursos cuya sucursal solo se conoce al cargarlos. ADR-006 §4: sin el permiso en esa
  // sucursal, 404, para no revelar que el recurso existe; un permiso de organización da 403.
  async requireInBranch(
    auth: { account: PermissionSubject },
    key: PermissionKey,
    branchId: string,
  ): Promise<void> {
    if (!isBranchScoped(key)) {
      if (!(await this.has(auth.account, key))) throw new ForbiddenException();
      return;
    }
    if (!(await this.has(auth.account, key, branchId))) throw new NotFoundException();
  }

  private effective(subject: PermissionSubject): Promise<EffectivePermissions> {
    let permissions = this.loaded.get(subject);
    if (!permissions) {
      permissions = this.load(subject);
      this.loaded.set(subject, permissions);
    }
    return permissions;
  }

  private async load(subject: PermissionSubject): Promise<EffectivePermissions> {
    const rows = await this.db
      .select({
        key: rolePermission.permissionKey,
        branchId: userRoleAssignment.branchId,
        organizationBranchIds: sql<string[]>`array(
          select ${branch.id}::text from ${branch}
          where ${branch.organizationId} = ${subject.organizationId} and ${branch.active}
        )`,
      })
      .from(userRoleAssignment)
      .innerJoin(role, eq(role.id, userRoleAssignment.roleId))
      .innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
      .where(
        and(
          eq(userRoleAssignment.userId, subject.id),
          eq(role.organizationId, subject.organizationId),
        ),
      );

    const byKey: EffectivePermissions['byKey'] = new Map();
    for (const row of rows) {
      let entry = byKey.get(row.key);
      if (!entry) {
        entry = { organization: false, branches: new Set() };
        byKey.set(row.key, entry);
      }
      if (row.branchId === null) entry.organization = true;
      else entry.branches.add(row.branchId);
    }
    return { byKey, organizationBranches: new Set(rows[0]?.organizationBranchIds ?? []) };
  }
}
