import { Inject, Injectable } from '@nestjs/common';
import { type Database, role, rolePermission, userRoleAssignment } from '@sisrep/db';
import type { PermissionKey } from '@sisrep/shared';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';

export interface PermissionSubject {
  id: string;
  organizationId: string;
}

// ADR-006 §3: permisos efectivos. Los de los roles de organización del usuario, más los de sus roles
// de sucursal en la sucursal indicada. Sin sucursal, solo cuentan los roles de organización.
// Lo usan las comprobaciones puntuales de 0B.4 (reset de contraseña) y el guard global de 0B.6.
@Injectable()
export class PermissionService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async has(
    subject: PermissionSubject,
    key: PermissionKey,
    branchId: string | null = null,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ ok: sql<number>`1` })
      .from(userRoleAssignment)
      .innerJoin(role, eq(role.id, userRoleAssignment.roleId))
      .innerJoin(rolePermission, eq(rolePermission.roleId, role.id))
      .where(
        and(
          eq(userRoleAssignment.userId, subject.id),
          eq(role.organizationId, subject.organizationId),
          eq(rolePermission.permissionKey, key),
          branchId === null
            ? isNull(userRoleAssignment.branchId)
            : or(isNull(userRoleAssignment.branchId), eq(userRoleAssignment.branchId, branchId)),
        ),
      )
      .limit(1);
    return row !== undefined;
  }
}
