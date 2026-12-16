import { REASON_MIN_LENGTH } from '@sisrep/shared';
import { z } from 'zod';

// Gestión de usuarios y roles desde la interfaz (OLEADA 3). Solo ADMIN. Ninguna respuesta lleva hashes
// ni secretos; la contraseña temporal sale una sola vez, en el alta y en la reactivación.

const reason = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, `El motivo es obligatorio: ${REASON_MIN_LENGTH} letras o más`)
  .max(500);

export const USER_STATUSES = ['PENDING_PASSWORD_CHANGE', 'ACTIVE', 'DISABLED'] as const;

export const createUserBody = z.strictObject({
  username: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9._-]{3,32}$/,
      'de 3 a 32 caracteres: letras, números, punto, guion o guion bajo',
    ),
  fullName: z.string().trim().min(1).max(120),
  roleId: z.uuid(),
  // Obligatoria con un rol de sucursal; prohibida con uno de organización.
  branchId: z.uuid().optional(),
});

export const userParams = z.strictObject({ id: z.uuid() });
export const assignmentParams = z.strictObject({ id: z.uuid(), assignmentId: z.uuid() });
export const deactivateBody = z.strictObject({ reason });
// Dar o quitar un rol cambia los permisos efectivos de alguien: pide motivo, como editar la matriz.
export const assignRoleBody = z.strictObject({
  roleId: z.uuid(),
  branchId: z.uuid().optional(),
  reason,
});
export const unassignRoleBody = z.strictObject({ reason });
export const roleParams = z.strictObject({ id: z.uuid() });
export const rolePermissionsBody = z.strictObject({
  permissions: z.array(z.string().min(3).max(60)).max(200),
  reason,
});

export const assignmentView = z.object({
  id: z.uuid(),
  roleId: z.uuid(),
  roleName: z.string(),
  roleScope: z.enum(['ORGANIZATION', 'BRANCH']),
  isAdminRole: z.boolean(),
  branchId: z.uuid().nullable(),
  branchName: z.string().nullable(),
});

export const userView = z.object({
  id: z.uuid(),
  username: z.string(),
  fullName: z.string(),
  status: z.enum(USER_STATUSES),
  isAdmin: z.boolean(),
  hasMfa: z.boolean(),
  isSelf: z.boolean(),
  passwordExpiresAt: z.string().nullable(),
  assignments: z.array(assignmentView),
  // Lo que la pantalla puede ofrecer; la API lo exige igual.
  can: z.object({
    deactivate: z.boolean(),
    reactivate: z.boolean(),
    resetPassword: z.boolean(),
    resetMfa: z.boolean(),
  }),
});

export const usersResponse = z.object({ items: z.array(userView) });

export const optionsResponse = z.object({
  roles: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      scope: z.enum(['ORGANIZATION', 'BRANCH']),
      isAdminRole: z.boolean(),
    }),
  ),
  branches: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
});

export const createdUserResponse = z.object({
  user: userView,
  temporaryPassword: z.string(),
  expiresAt: z.string(),
});

export const roleView = z.object({
  id: z.uuid(),
  name: z.string(),
  scope: z.enum(['ORGANIZATION', 'BRANCH']),
  isAdminRole: z.boolean(),
  provisional: z.boolean(),
  userCount: z.number().int(),
  permissions: z.array(z.string()),
  // El rol ADMIN no se edita desde la interfaz.
  locked: z.boolean(),
});

export const rolesResponse = z.object({
  roles: z.array(roleView),
  permissions: z.array(
    z.object({
      key: z.string(),
      module: z.string(),
      scope: z.enum(['ORGANIZATION', 'BRANCH']),
      description: z.string(),
    }),
  ),
});
