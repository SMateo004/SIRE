import { PERMISSIONS, type PermissionKey } from '@sisrep/shared';

const BRANCH_SCOPED = new Set<PermissionKey>(
  PERMISSIONS.filter((p) => p.scope === 'BRANCH').map((p) => p.key),
);

// ADR-006 §4: los permisos de sucursal se evalúan contra una sucursal; el resto, contra la organización.
export const isBranchScoped = (key: PermissionKey): boolean => BRANCH_SCOPED.has(key);
