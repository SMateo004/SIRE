// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken } from '../../session/access-token';
import {
  apiError,
  json,
  meBody,
  openScreen,
  SC1,
  SC2,
  SELLER_PERMISSIONS,
  stubApi,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

describe('marco del mostrador', () => {
  it('el menú solo tiene las pantallas permitidas y marca la actual', async () => {
    stubApi({ 'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)) });
    await openScreen('/stock', 'Stock por sucursal');
    const nav = screen.getByRole('navigation', { name: 'Mostrador' });
    // La tecla del atajo se ve, pero queda fuera del nombre del enlace (aria-hidden).
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => [l.textContent, l.getAttribute('aria-keyshortcuts')]),
    ).toEqual([
      ['Inicio', null],
      ['Buscar repuestosF3', 'F3'],
      ['Venta rápidaF2', 'F2'],
      ['CotizaciónF4', 'F4'],
      ['Stock por sucursal', null],
    ]);
    expect(within(nav).getByRole('link', { name: 'Venta rápida' })).toBeTruthy();
    expect(
      within(nav).getByRole('link', { name: 'Stock por sucursal' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('cambiar la sucursal activa pide un token nuevo y vuelve a leer la sesión', async () => {
    let active: string | null = null;
    const token = crypto.randomUUID();
    const api = stubApi({
      'GET /auth/me': () =>
        json(meBody(SELLER_PERMISSIONS, { activeBranchId: active, branches: [SC1, SC2] })),
      'POST /auth/active-branch': ({ body }) => {
        active = (body as { branchCode: string }).branchCode === 'SC2' ? SC2.id : SC1.id;
        return json({ accessToken: token, tokenType: 'Bearer', expiresIn: 600, scope: 'full' });
      },
      'GET /stock': () => json({ items: [], nextCursor: null }),
    });
    await openScreen('/venta', 'Venta rápida');
    expect(screen.getByText('Elige la sucursal activa para continuar.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Sucursal activa'), { target: { value: 'SC2' } });

    await screen.findByRole('combobox', { name: 'Agregar repuesto' });
    expect(api.requests('POST', '/auth/active-branch')[0]!.body).toEqual({ branchCode: 'SC2' });
    expect(getAccessToken()).toBe(token);
    expect(screen.getByLabelText<HTMLSelectElement>('Sucursal activa').value).toBe('SC2');
  });

  it('si la API rechaza la sucursal, lo dice y no cambia nada', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS, { branches: [SC1, SC2] })),
      'POST /auth/active-branch': () =>
        apiError(404, 'NOT_FOUND', 'Sucursal inexistente o sin acceso'),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    fireEvent.change(screen.getByLabelText('Sucursal activa'), { target: { value: 'SC2' } });
    expect(await screen.findByText('Sucursal inexistente o sin acceso')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('Sucursal activa').value).toBe('SC1'),
    );
  });

  it('F2, F3 y F4 abren venta, búsqueda y cotización desde cualquier pantalla permitida', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /cotizaciones': () => json({ items: [] }),
      'GET /stock': () => json({ items: [], nextCursor: null }),
    });
    await openScreen('/stock', 'Stock por sucursal');
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByRole('heading', { level: 1, name: 'Venta rápida' });
    fireEvent.keyDown(window, { key: 'F3' });
    await screen.findByRole('heading', { level: 1, name: 'Buscar repuestos' });
    fireEvent.keyDown(window, { key: 'F4' });
    await screen.findByRole('heading', { level: 1, name: 'Cotización' });
  });

  it('sin la pantalla en sus permisos, su atajo no hace nada', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(['producto.ver', 'stock.ver'])),
      'GET /stock': () => json({ items: [], nextCursor: null }),
    });
    await openScreen('/stock', 'Stock por sucursal');
    fireEvent.keyDown(window, { key: 'F2' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('heading', { level: 1, name: 'Stock por sucursal' })).toBeTruthy();
  });
});
