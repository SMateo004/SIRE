// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  SC1,
  stubApi,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

// Se generan en cada corrida: ninguna prueba lleva contraseñas literales (CLAUDE.md §8).
const firstTemporary = crypto.randomUUID();
const secondTemporary = crypto.randomUUID();

beforeEach(() => {
  installFakeLocks();
  installDialogPolyfill();
});
afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const ME = ['usuario.gestionar', 'rol.gestionar'];
const SELLER_ROLE = {
  id: '018f0000-0000-7000-8000-0000000000b1',
  name: 'Vendedor',
  scope: 'BRANCH',
  isAdminRole: false,
};
const ADMIN_ROLE = {
  id: '018f0000-0000-7000-8000-0000000000b2',
  name: 'Administrador',
  scope: 'ORGANIZATION',
  isAdminRole: true,
};
const OPTIONS = { roles: [ADMIN_ROLE, SELLER_ROLE], branches: [SC1] };
const CAN_NONE = { deactivate: false, reactivate: false, resetPassword: false, resetMfa: false };

const user = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  username: 'ana',
  fullName: 'Ana Pérez',
  status: 'ACTIVE',
  isAdmin: false,
  hasMfa: false,
  isSelf: false,
  passwordExpiresAt: null,
  assignments: [
    {
      id: crypto.randomUUID(),
      roleId: SELLER_ROLE.id,
      roleName: 'Vendedor',
      roleScope: 'BRANCH',
      isAdminRole: false,
      branchId: SC1.id,
      branchName: SC1.name,
    },
  ],
  can: { ...CAN_NONE, deactivate: true, resetPassword: true },
  ...over,
});

describe('usuarios', () => {
  it('lista usuarios con su estado y roles', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [user()] }),
    });
    await openScreen('/usuarios', 'Usuarios');
    const table = await screen.findByRole('table', { name: 'Personas con acceso al sistema' });
    expect(within(table).getByText('Ana Pérez')).toBeTruthy();
    expect(within(table).getByText('Activo')).toBeTruthy();
    expect(within(table).getByText('Vendedor en Sucursal 1')).toBeTruthy();
  });

  it('crear: lo que falta se ve, el rol de administrador no se ofrece y la contraseña temporal sale una vez', async () => {
    const created = user({
      username: 'luis',
      fullName: 'Luis Rojas',
      status: 'PENDING_PASSWORD_CHANGE',
    });
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [] }),
      'POST /users': () =>
        json(
          {
            user: created,
            temporaryPassword: firstTemporary,
            expiresAt: '2026-12-06T12:00:00.000Z',
          },
          201,
        ),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Crear usuario' }));
    const dialog = await screen.findByRole('dialog', { name: 'Crear usuario' });
    const missing = within(within(dialog).getByRole('list', { name: 'Falta completar' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(missing).toHaveLength(3);
    expect(within(dialog).queryByRole('option', { name: 'Administrador' })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Usuario/), { target: { value: 'luis' } });
    fireEvent.change(within(dialog).getByLabelText('Nombre completo'), {
      target: { value: 'Luis Rojas' },
    });
    fireEvent.change(within(dialog).getByLabelText('Rol'), { target: { value: SELLER_ROLE.id } });
    expect(within(dialog).getByText('La sucursal: ese rol es de sucursal.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Sucursal'), { target: { value: SC1.id } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear' }));
    expect((await screen.findByTestId('temporary-password')).textContent).toBe(firstTemporary);
    expect(api.requests('POST', '/users')[0]?.body).toEqual({
      username: 'luis',
      fullName: 'Luis Rojas',
      roleId: SELLER_ROLE.id,
      branchId: SC1.id,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ya la anoté' }));
    await waitFor(() => expect(screen.queryByTestId('temporary-password')).toBeNull());
  });

  it('desactivar exige motivo y si pide el paso reciente lo pide y reintenta', async () => {
    const u = user();
    let attempts = 0;
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [u] }),
      [`POST /users/${u.id}/deactivate`]: () => {
        attempts += 1;
        return attempts === 1
          ? apiError(403, 'STEP_UP_REQUIRED')
          : json({ ...u, status: 'DISABLED', can: { ...CAN_NONE, reactivate: true } });
      },
      'POST /auth/mfa/step-up': () => new Response(null, { status: 204 }),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Administrar a Ana Pérez' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Desactivar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Desactivar a Ana Pérez' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Desactivar' }));
    expect(within(dialog).getByText('Escribe el motivo (3 letras o más).')).toBeTruthy();
    expect(api.requests('POST', `/users/${u.id}/deactivate`)).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Motivo (obligatorio)'), {
      target: { value: 'Dejó la tienda' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Desactivar' }));
    const step = await screen.findByRole('dialog', {
      name: 'Confirma con tu código de autenticación',
    });
    fireEvent.change(within(step).getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    });
    fireEvent.click(within(step).getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Desactivado')).toBeTruthy();
    expect(api.requests('POST', '/auth/mfa/step-up')[0]?.body).toEqual({ code: '123456' });
    expect(api.requests('POST', `/users/${u.id}/deactivate`)).toHaveLength(2);
    expect(api.requests('POST', `/users/${u.id}/deactivate`)[1]?.body).toEqual({
      reason: 'Dejó la tienda',
    });
  });

  it('sin permiso de desactivar (uno mismo, último administrador) el botón no existe', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [user({ isSelf: true, can: CAN_NONE })] }),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Administrar a Ana Pérez' }));
    expect(await screen.findByText(/No puedes desactivarte a ti mismo/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Desactivar' })).toBeNull();
  });

  it('resetear la contraseña pide la contraseña del administrador y muestra la nueva una vez', async () => {
    const u = user();
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [u] }),
      [`POST /users/${u.id}/password-reset`]: () =>
        json({ temporaryPassword: secondTemporary, expiresAt: '2026-12-06T12:00:00.000Z' }),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Administrar a Ana Pérez' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resetear contraseña' }));
    const dialog = await screen.findByRole('dialog', { name: /Resetear la contraseña de Ana/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Resetear' }));
    expect(within(dialog).getByText('Escribe tu contraseña.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Tu contraseña'), {
      target: { value: 'la-del-admin' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Resetear' }));
    expect((await screen.findByTestId('temporary-password')).textContent).toBe(secondTemporary);
    expect(api.requests('POST', `/users/${u.id}/password-reset`)[0]?.body).toEqual({
      actorPassword: 'la-del-admin',
    });
  });

  it('un error de la API se dice con su mensaje', async () => {
    const u = user();
    stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [u] }),
      [`POST /users/${u.id}/roles`]: () =>
        apiError(409, 'ADMIN_ROLE_CONSOLE_ONLY', 'Ese rol solo se da por consola.'),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Administrar a Ana Pérez' }));
    const form = (await screen.findByText('Asignar un rol')).closest('div') as HTMLElement;
    fireEvent.change(within(form).getByLabelText('Rol'), { target: { value: ADMIN_ROLE.id } });
    fireEvent.change(within(form).getByLabelText('Motivo de la asignación (obligatorio)'), {
      target: { value: 'Prueba' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar' }));
    expect(await screen.findByText('Ese rol solo se da por consola.')).toBeTruthy();
  });

  it('dar un rol pide motivo: sin él el botón no se activa y el motivo viaja a la API', async () => {
    const u = user({ assignments: [] });
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [u] }),
      [`POST /users/${u.id}/roles`]: () => json(u),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Administrar a Ana Pérez' }));
    const form = (await screen.findByText('Asignar un rol')).closest('div') as HTMLElement;
    fireEvent.change(within(form).getByLabelText('Rol'), { target: { value: SELLER_ROLE.id } });
    fireEvent.change(within(form).getByLabelText('Sucursal'), { target: { value: SC1.id } });
    const assign = within(form).getByRole('button', { name: 'Asignar' });
    expect(assign.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(form).getByLabelText('Motivo de la asignación (obligatorio)'), {
      target: { value: 'ab' },
    });
    expect(assign.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(form).getByLabelText('Motivo de la asignación (obligatorio)'), {
      target: { value: 'Cubre vacaciones' },
    });
    fireEvent.click(assign);
    await waitFor(() => expect(api.requests('POST', `/users/${u.id}/roles`)).toHaveLength(1));
    expect(api.requests('POST', `/users/${u.id}/roles`)[0]!.body).toEqual({
      roleId: SELLER_ROLE.id,
      branchId: SC1.id,
      reason: 'Cubre vacaciones',
    });
  });

  it('quitar un rol abre un diálogo que pide motivo antes de llamar a la API', async () => {
    const u = user();
    const assignment = u.assignments[0]!;
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /users/options': () => json(OPTIONS),
      'GET /users': () => json({ items: [u] }),
      [`DELETE /users/${u.id}/roles/${assignment.id}`]: () => json({ ...u, assignments: [] }),
    });
    await openScreen('/usuarios', 'Usuarios');
    fireEvent.click(await screen.findByRole('button', { name: 'Administrar a Ana Pérez' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar el rol Vendedor' }));
    const dialog = await screen.findByRole('dialog', {
      name: '¿Quitar el rol Vendedor a Ana Pérez?',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, quitar el rol' }));
    expect(
      within(dialog).getByText('Escribe el motivo de la asignación: 3 letras o más.'),
    ).toBeTruthy();
    expect(api.requests('DELETE', `/users/${u.id}/roles/${assignment.id}`)).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Motivo de quitar el rol (obligatorio)'), {
      target: { value: 'Ya no atiende ahí' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, quitar el rol' }));
    await waitFor(() =>
      expect(api.requests('DELETE', `/users/${u.id}/roles/${assignment.id}`)).toHaveLength(1),
    );
    expect(api.requests('DELETE', `/users/${u.id}/roles/${assignment.id}`)[0]!.body).toEqual({
      reason: 'Ya no atiende ahí',
    });
  });
});
