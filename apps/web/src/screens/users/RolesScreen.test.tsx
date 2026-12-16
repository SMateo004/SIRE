// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import { installDialogPolyfill, json, meBody, openScreen, stubApi } from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';
import { diffPermissions } from './roles-rules';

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

const role = (over: Record<string, unknown>) => ({
  id: crypto.randomUUID(),
  name: 'Vendedor',
  scope: 'BRANCH',
  isAdminRole: false,
  provisional: true,
  userCount: 2,
  permissions: ['producto.ver'],
  locked: false,
  ...over,
});
const PERMS = [
  { key: 'producto.ver', module: 'Catálogo', scope: 'BRANCH', description: 'Ver productos' },
  { key: 'venta.crear', module: 'Ventas', scope: 'BRANCH', description: 'Vender' },
  { key: 'usuario.gestionar', module: 'Usuarios', scope: 'ORGANIZATION', description: 'Usuarios' },
];

describe('diffPermissions', () => {
  it('separa lo agregado de lo quitado', () => {
    expect(diffPermissions(['a', 'b'], ['b', 'c'])).toEqual({ added: ['c'], removed: ['a'] });
    expect(diffPermissions(['a'], ['a'])).toEqual({ added: [], removed: [] });
  });
});

describe('roles y permisos', () => {
  it('el administrador va bloqueado y sin botón de editar', async () => {
    const admin = role({
      name: 'Administrador',
      isAdminRole: true,
      locked: true,
      scope: 'ORGANIZATION',
      permissions: PERMS.map((p) => p.key),
    });
    stubApi({
      'GET /auth/me': () => json(meBody(['rol.gestionar'])),
      'GET /roles': () => json({ roles: [admin, role({})], permissions: PERMS }),
    });
    await openScreen('/roles', 'Roles y permisos');
    await screen.findByRole('table', { name: 'Permisos por rol' });
    expect(screen.getByText('Bloqueado', { exact: true })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Editar permisos de Administrador' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Editar permisos de Vendedor' })).toBeTruthy();
  });

  it('editar: pide motivo, confirma con el efecto y manda solo el conjunto nuevo', async () => {
    const seller = role({});
    const saved = {
      roles: [{ ...seller, permissions: ['producto.ver', 'venta.crear'] }],
      permissions: PERMS,
    };
    const api = stubApi({
      'GET /auth/me': () => json(meBody(['rol.gestionar'])),
      'GET /roles': () => json({ roles: [seller], permissions: PERMS }),
      [`PUT /roles/${seller.id}/permissions`]: () => json(saved),
    });
    await openScreen('/roles', 'Roles y permisos');
    fireEvent.click(await screen.findByRole('button', { name: 'Editar permisos de Vendedor' }));
    const panel = await screen.findByRole('region', { name: 'Editar permisos de Vendedor' });
    expect(
      within(panel).getByRole<HTMLButtonElement>('button', { name: 'Guardar cambios' }).disabled,
    ).toBe(true);
    // El rol de sucursal no ofrece permisos de organización.
    expect(screen.queryByRole('checkbox', { name: 'Vendedor: usuario.gestionar' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vendedor: venta.crear' }));
    expect(within(panel).getByText('Se agregan 1 y se quitan 0.')).toBeTruthy();
    // Con cambios pero sin motivo, guardar sigue bloqueado.
    expect(
      within(panel).getByRole<HTMLButtonElement>('button', { name: 'Guardar cambios' }).disabled,
    ).toBe(true);
    fireEvent.change(within(panel).getByLabelText('Motivo del cambio (obligatorio)'), {
      target: { value: 'Puede vender' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Guardar cambios' }));
    const confirm = await screen.findByRole('dialog', {
      name: '¿Guardar los permisos de Vendedor?',
    });
    expect(within(confirm).getByText(/Afecta a 2 usuarios/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Sí, guardar' }));
    expect(await screen.findByText('Permisos guardados.')).toBeTruthy();
    expect(api.requests('PUT', `/roles/${seller.id}/permissions`)[0]?.body).toEqual({
      permissions: ['producto.ver', 'venta.crear'],
      reason: 'Puede vender',
    });
  });
});
