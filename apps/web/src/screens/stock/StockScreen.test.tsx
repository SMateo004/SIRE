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
      'Producto ▲SKUSucursalCantidadUbicación',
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

  const settle = () => new Promise((r) => setTimeout(r, 450));

  it('los filtros van al servidor tras la última tecla y vuelven a la primera página', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS, { branches: [SC1, SC2] })),
      'GET /stock': ({ path }) =>
        path.includes('q=')
          ? json({ items: [row('Correa', SC2, '3', 'C-2')], nextCursor: null })
          : json({ items: [row('Bomba', SC1, '4', 'B-1')], nextCursor: 'c1' }),
    });
    await openScreen('/stock', 'Stock por sucursal');
    await screen.findByRole('cell', { name: 'Bomba' });

    const text = screen.getByLabelText('Buscar (nombre, SKU o código)');
    fireEvent.change(text, { target: { value: 'cor' } });
    fireEvent.change(text, { target: { value: 'correa 5' } });
    fireEvent.change(screen.getByLabelText('Sucursal'), { target: { value: SC2.id } });
    fireEvent.change(screen.getByLabelText('Ubicación (empieza con)'), {
      target: { value: ' c-' },
    });
    fireEvent.click(screen.getByLabelText('Solo con stock'));
    await screen.findByRole('cell', { name: 'Correa' });
    await settle();

    // Una sola consulta con todo lo escrito; sin el cursor de la lista anterior.
    expect(api.requests('GET', '/stock').map((r) => r.path)).toEqual([
      '/stock?limit=100',
      `/stock?limit=100&q=correa+5&branchId=${SC2.id}&location=c-&inStock=true`,
    ]);
    expect(screen.queryByRole('cell', { name: 'Bomba' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    await screen.findByRole('cell', { name: 'Bomba' });
    expect(api.requests('GET', '/stock').at(-1)!.path).toBe('/stock?limit=100');
  });

  it('sin filas con filtros lo dice', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /stock': ({ path }) =>
        json({
          items: path.includes('q=') ? [] : [row('Bomba', SC1, '4', 'B-1')],
          nextCursor: null,
        }),
    });
    await openScreen('/stock', 'Stock por sucursal');
    await screen.findByRole('cell', { name: 'Bomba' });
    fireEvent.change(screen.getByLabelText('Buscar (nombre, SKU o código)'), {
      target: { value: 'nada' },
    });
    expect(await screen.findByText('Ninguna fila cumple los filtros.')).toBeTruthy();
  });

  it('el encabezado ordena: primer clic ascendente, segundo descendente; el cursor sigue el orden', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /stock': ({ path }) =>
        path.includes('cursor=')
          ? json({ items: [row('Faro', SC1, '1', 'F-1')], nextCursor: null })
          : json({ items: [row('Bomba', SC1, '4', 'B-1')], nextCursor: 'k1' }),
    });
    await openScreen('/stock', 'Stock por sucursal');
    await screen.findByRole('cell', { name: 'Bomba' });
    const header = (name: string) => screen.getByRole('columnheader', { name: new RegExp(name) });
    expect(header('Producto').getAttribute('aria-sort')).toBe('ascending');
    expect(header('Cantidad').getAttribute('aria-sort')).toBe('none');

    fireEvent.click(within(header('Cantidad')).getByRole('button'));
    await settle();
    expect(header('Cantidad').getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(within(header('Cantidad')).getByRole('button'));
    await settle();
    expect(header('Cantidad').getAttribute('aria-sort')).toBe('descending');
    expect(header('Producto').getAttribute('aria-sort')).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await screen.findByRole('cell', { name: 'Faro' });
    expect(api.requests('GET', '/stock').map((r) => r.path)).toEqual([
      '/stock?limit=100',
      '/stock?limit=100&sort=quantity',
      '/stock?limit=100&sort=quantity&dir=desc',
      '/stock?limit=100&sort=quantity&dir=desc&cursor=k1',
    ]);
  });

  it('una respuesta lenta de un filtro anterior no pisa la lista', async () => {
    let releaseSlow: (() => void) | undefined;
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /stock': ({ path }) => {
        if (path.includes('q=lento'))
          return new Promise((resolve) => {
            releaseSlow = () =>
              resolve(json({ items: [row('Lento', SC1, '1', 'L-1')], nextCursor: null }));
          });
        if (path.includes('q=rapido'))
          return json({ items: [row('Rapido', SC1, '2', 'R-1')], nextCursor: null });
        return json({ items: [row('Bomba', SC1, '4', 'B-1')], nextCursor: null });
      },
    });
    await openScreen('/stock', 'Stock por sucursal');
    await screen.findByRole('cell', { name: 'Bomba' });
    const text = screen.getByLabelText('Buscar (nombre, SKU o código)');
    fireEvent.change(text, { target: { value: 'lento' } });
    await settle();
    fireEvent.change(text, { target: { value: 'rapido' } });
    await screen.findByRole('cell', { name: 'Rapido' });
    releaseSlow!();
    await settle();
    expect(screen.queryByRole('cell', { name: 'Lento' })).toBeNull();
    expect(screen.getByRole('cell', { name: 'Rapido' })).toBeTruthy();
  });

  it('sin stock.ver no pide el stock', async () => {
    const api = stubApi({ 'GET /auth/me': () => json(meBody(['producto.ver'])) });
    await openScreen('/stock', 'Stock por sucursal');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
    expect(api.requests('GET', '/stock')).toHaveLength(0);
  });
});

describe('historial de movimientos', () => {
  const movement = (type: string, quantity: string, createdAt: string, reason: string) => ({
    id: crypto.randomUUID(),
    type,
    quantity,
    location: 'B-1',
    reason,
    createdAt,
  });

  it('abre el historial desde el producto, filtra por tipo y guarda un ajuste con motivo', async () => {
    const bomba = row('Bomba', SC1, '4', 'B-1');
    const api = stubApi({
      'GET /auth/me': () => json(meBody([...SELLER_PERMISSIONS, 'stock.ajustar'])),
      'GET /stock': () => json({ items: [bomba], nextCursor: null }),
      [`GET /productos/${bomba.productId}/kardex`]: () =>
        json({
          stock: '4',
          movements: [
            movement('SALE_EXIT', '-1', '2026-12-10T15:00:00.000Z', 'Venta de mostrador'),
            movement('INITIAL_STOCK', '5', '2026-12-01T15:00:00.000Z', 'Conteo inicial'),
          ],
        }),
      'POST /stock/ajustes': () => json({ stockAfter: '3' }, 201),
    });
    await openScreen('/stock', 'Stock por sucursal');
    fireEvent.click(await screen.findByRole('button', { name: 'Bomba' }));
    await screen.findByRole('cell', { name: 'Venta de mostrador' });

    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'INITIAL_STOCK' } });
    expect(screen.queryByRole('cell', { name: 'Venta de mostrador' })).toBeNull();
    expect(screen.getByRole('cell', { name: 'Conteo inicial' })).toBeTruthy();
    // Sin stock.reubicar no se ofrece cambiar la ubicación.
    expect(screen.queryByRole('form', { name: 'Cambiar ubicación' })).toBeNull();

    const form = screen.getByRole('form', { name: 'Ajustar stock' });
    fireEvent.change(within(form).getByLabelText(/Cantidad/), { target: { value: '-1' } });
    fireEvent.change(within(form).getByLabelText(/Motivo/), { target: { value: 'Pieza rota' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar ajuste' }));
    await screen.findByText('Ajuste guardado. Quedan 3.');
    expect(api.requests('POST', '/stock/ajustes')[0]!.body).toEqual({
      productId: bomba.productId,
      branchId: SC1.id,
      quantity: '-1',
      reason: 'Pieza rota',
    });
  });
});
