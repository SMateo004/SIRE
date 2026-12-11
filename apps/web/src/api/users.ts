import { z } from 'zod';
import { authPath } from '../session/auth-path';
import { authedRequest } from '../session/authed-request';

// Usuarios y roles (OLEADA 3). Solo ADMIN: la API lo exige. La contraseña temporal solo viaja en las
// respuestas de alta, reactivación y reset, y la pantalla la muestra una vez.

export const USER_STATUSES = ['PENDING_PASSWORD_CHANGE', 'ACTIVE', 'DISABLED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

const scope = z.enum(['ORGANIZATION', 'BRANCH']);

const assignment = z.object({
  id: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  roleScope: scope,
  isAdminRole: z.boolean(),
  branchId: z.string().nullable(),
  branchName: z.string().nullable(),
});

const user = z.object({
  id: z.string(),
  username: z.string(),
  fullName: z.string(),
  status: z.enum(USER_STATUSES),
  isAdmin: z.boolean(),
  hasMfa: z.boolean(),
  isSelf: z.boolean(),
  passwordExpiresAt: z.string().nullable(),
  assignments: z.array(assignment),
  can: z.object({
    deactivate: z.boolean(),
    reactivate: z.boolean(),
    resetPassword: z.boolean(),
    resetMfa: z.boolean(),
  }),
});
export type UserRow = z.infer<typeof user>;
export type Assignment = z.infer<typeof assignment>;

const options = z.object({
  roles: z.array(z.object({ id: z.string(), name: z.string(), scope, isAdminRole: z.boolean() })),
  branches: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
});
export type UserOptions = z.infer<typeof options>;

const withTemporary = z.object({
  user,
  temporaryPassword: z.string(),
  expiresAt: z.string(),
});
export type WithTemporary = z.infer<typeof withTemporary>;

const enc = encodeURIComponent;

type NewUser = { username: string; fullName: string; roleId: string; branchId?: string };

/** Los usuarios de la tienda propia (`/users`) o, desde la plataforma, los de una tienda (ADR-039). */
function makeUsersApi(base: string, platform: boolean) {
  return {
    platform,
    fetchUsers: () => authedRequest(base, { schema: z.object({ items: z.array(user) }) }),
    fetchUserOptions: () =>
      authedRequest(`${base}/${platform ? 'opciones' : 'options'}`, { schema: options }),
    createUser: (body: NewUser) =>
      authedRequest(base, { method: 'POST', body, schema: withTemporary }),
    deactivateUser: (id: string, reason: string) =>
      authedRequest(`${base}/${enc(id)}/deactivate`, {
        method: 'POST',
        body: { reason },
        schema: user,
      }),
    reactivateUser: (id: string) =>
      authedRequest(`${base}/${enc(id)}/reactivate`, { method: 'POST', schema: withTemporary }),
    assignRole: (id: string, body: { roleId: string; branchId?: string; reason: string }) =>
      authedRequest(`${base}/${enc(id)}/roles`, { method: 'POST', body, schema: user }),
    unassignRole: (id: string, assignmentId: string, reason: string) =>
      authedRequest(`${base}/${enc(id)}/roles/${enc(assignmentId)}`, {
        method: 'DELETE',
        body: { reason },
        schema: user,
      }),
    /** En la tienda pide la contraseña de quien lo hace; la plataforma confirma solo con el 2FA. */
    resetPassword: (id: string, actorPassword: string) =>
      authedRequest(`${base}/${enc(id)}/password-reset`, {
        method: 'POST',
        ...(!platform && { body: { actorPassword } }),
        schema: z.object({ temporaryPassword: z.string(), expiresAt: z.string() }),
      }),
    resetMfa: (id: string) =>
      authedRequest(`${base}/${enc(id)}/mfa-reset`, { method: 'POST', schema: z.undefined() }),
  };
}

export type UsersApi = ReturnType<typeof makeUsersApi>;
export const storeUsersApi = makeUsersApi('/users', false);
export const platformUsersApi = (storeId: string) =>
  makeUsersApi(`/plataforma/tiendas/${enc(storeId)}/usuarios`, true);

/** Paso reciente: un código vigente del 2FA habilita las acciones sensibles unos minutos. */
export const stepUp = (code: string) =>
  authedRequest(authPath('/mfa/step-up'), {
    method: 'POST',
    body: { code },
    schema: z.undefined(),
  });

const roleRow = z.object({
  id: z.string(),
  name: z.string(),
  scope,
  isAdminRole: z.boolean(),
  provisional: z.boolean(),
  userCount: z.number(),
  permissions: z.array(z.string()),
  locked: z.boolean(),
});
export type RoleRow = z.infer<typeof roleRow>;

const matrix = z.object({
  roles: z.array(roleRow),
  permissions: z.array(
    z.object({ key: z.string(), module: z.string(), scope, description: z.string() }),
  ),
});
export type Matrix = z.infer<typeof matrix>;

export const fetchRoles = () => authedRequest('/roles', { schema: matrix });

export const saveRolePermissions = (id: string, permissions: string[], reason: string) =>
  authedRequest(`/roles/${enc(id)}/permissions`, {
    method: 'PUT',
    body: { permissions, reason },
    schema: matrix,
  });
