// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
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

const row = (name: string, branch: typeof SC1, quantity: string, location: string) => ({
  productId: crypto.randomUUID(),
  productName: name,
  sku: `SIS-${name.length}`,
  branchId: branch.id,
  branchName: branch.name,
  location,
  quantity,
});

describe('stock por sucursal', () => {
  it('recorre GET /stock con nextCursor: cada página se agrega debajo, sin repetir', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /stock': ({ path }) => {
        if (path.includes('cursor=c2'))
          return json({ items: [row('Faro', SC1, '1', 'F-1')], nextCursor: null });
        if (path.includes('cursor=c1'))
          return json({ items: [row('Correa', SC2, '0', 'C-2')], nextCursor: 'c2' });
        return json({ items: [row('Bomba', SC1, '4', 'B-1')], nextCursor: 'c1' });
      },
    });
    await openScreen('/stock', 'Stock por sucursal');
    await screen.findByRole('cell', { name: 'Bomba' });

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await screen.findByRole('cell', { name: 'Correa' });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await screen.findByRole('cell', { name: 'Faro' });

    const table = screen.getByRole('table', { name: 'Stock por sucursal' });
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual([
      'ProductoSKUSucursalCantidadUbicación',
      `BombaSIS-5${SC1.name}4B-1`,
      `CorreaSIS-6${SC2.name}0C-2`,
      `FaroSIS-4${SC1.name}1F-1`,
    ]);
    // La última página no tiene cursor: ya no se ofrece otra.
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
    expect(screen.getByText('Se mostraron todas las filas (3).')).toBeTruthy();
    expect(api.requests('GET', '/stock').map((r) => r.path)).toEqual([
      '/stock?limit=100',
      '/stock?limit=100&cursor=c1',
      '/stock?limit=100&cursor=c2',
    ]);
  });

  it('si el cursor ya no vale (422), vuelve a la primera página y lo dice', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /stock': ({ path }) =>
        path.includes('cursor=')
          ? apiError(
              422,
              'INVALID_CURSOR',
              'El cursor no es válido: vuelva a pedir la primera página.',
            )
          : json({ items: [row('Bomba', SC1, '4', 'B-1')], nextCursor: 'viejo' }),
    });
    await openScreen('/stock', 'Stock por sucursal');
    await screen.findByRole('cell', { name: 'Bomba' });

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    expect(
      await screen.findByText('El cursor no es válido: vuelva a pedir la primera página.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Volver a la primera página' })).toBeTruthy();
  });

  it('sin stock.ver no pide el stock', async () => {
    const api = stubApi({ 'GET /auth/me': () => json(meBody(['producto.ver'])) });
    await openScreen('/stock', 'Stock por sucursal');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
    expect(api.requests('GET', '/stock')).toHaveLength(0);
  });
});
