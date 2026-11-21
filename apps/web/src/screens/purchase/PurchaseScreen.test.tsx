// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  json,
  meBody,
  openScreen,
  SC1,
  stubApi,
  type Handler,
} from '../../testing/api-stub';
import { item, searchBody } from '../../testing/catalog-fixtures';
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

const bujia = item({ name: 'Bujía iridio Kalmar' });
const filtro = item({ name: 'Filtro de aceite Ventrix', price: null });
const BUYER_WITHOUT_COST = ADMIN_PERMISSIONS.filter((p) => p !== 'producto.ver_costo');

const purchase = (withCost: boolean) => ({
  id: crypto.randomUUID(),
  status: 'CONFIRMED',
  items: [
    { lineNumber: 1, productId: bujia.id, quantity: '10', location: 'A-1' },
    { lineNumber: 2, productId: filtro.id, quantity: '20', location: 'F-9' },
  ].map((l, i) => (withCost ? { ...l, realUnitCost: ['1.0030', '1.0025'][i] } : l)),
});

function setUp(permissions: string[], post: Handler) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions)),
    'GET /catalog/search': ({ path }) =>
      json(searchBody(path.includes('filtro') ? [filtro] : [bujia])),
    'POST /compras': post,
  });
}

async function add(text: string) {
  const box = await screen.findByRole('combobox', { name: 'Agregar repuesto a la compra' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByRole('listbox');
  fireEvent.keyDown(box, { key: 'Enter' });
}

const set = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('compra con costos adicionales', () => {
  it('con producto.ver_costo: vista previa del costo real y el costo real que guardó la API', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    expect(await screen.findByText(`Ingresa en ${SC1.name}.`)).toBeTruthy();
    await add('bujia');
    // Un producto sin precio aprobado también se compra.
    await add('filtro');
    set('Cantidad de Bujía iridio Kalmar', '10');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '1');
    set('Ubicación de Bujía iridio Kalmar', 'A-1');
    set('Cantidad de Filtro de aceite Ventrix', '20');
    set('Costo unitario de Filtro de aceite Ventrix (Bs)', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Agregar costo adicional' }));
    set('Tipo del costo adicional 1', 'FREIGHT');
    set('Importe del costo adicional 1 (Bs)', '0.10');
    set('Reparto del costo adicional 1', 'BY_VALUE');

    const table = screen.getByRole('table', { name: 'Líneas de la compra' });
    const header = within(table)
      .getAllByRole('columnheader')
      .map((c) => c.textContent);
    expect(header).toContain('Costo real (vista previa)');
    // Mismo prorrateo que la API: 0,10 entre valores 10 y 20 da 0,03 y 0,06, y el centavo que falta
    // va al mayor resto (la segunda): 0,07.
    expect(within(table).getByText('Bs 1,0030')).toBeTruthy();
    expect(within(table).getByText('Bs 1,0035')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));

    const done = await screen.findByRole('list', { name: 'Costo real por unidad' });
    expect(
      within(done)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(['Bujía iridio Kalmar: Bs 1,0030', 'Filtro de aceite Ventrix: Bs 1,0025']);
    expect(api.requests('POST', '/compras')[0]!.body).toEqual({
      branchId: SC1.id,
      items: [
        { productId: bujia.id, quantity: '10', unitCost: '1', location: 'A-1' },
        { productId: filtro.id, quantity: '20', unitCost: '1' },
      ],
      extraCosts: [{ kind: 'FREIGHT', amount: '0.10', allocation: 'BY_VALUE' }],
    });
  });

  it('sin producto.ver_costo no hay costo real: ni vista previa ni resultado', async () => {
    setUp(BUYER_WITHOUT_COST, () => json(purchase(false), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Cantidad de Bujía iridio Kalmar', '2');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '5');
    const table = screen.getByRole('table', { name: 'Líneas de la compra' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((c) => c.textContent),
    ).not.toContain('Costo real (vista previa)');
    expect(screen.queryByText(/Costo real/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));

    expect(await screen.findByText('Compra registrada.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Costo real por unidad' })).toBeNull();
  });

  it('con un dato incompleto la vista previa espera, y la API explica el rechazo', async () => {
    setUp(ADMIN_PERMISSIONS, () =>
      apiError(409, 'LOCATION_MISMATCH', 'La ubicación no coincide con la del producto.'),
    );
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Cantidad de Bujía iridio Kalmar', '2');
    expect(screen.getByText('Completa cantidad y costo')).toBeTruthy();
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    expect(await screen.findByText('La ubicación no coincide con la del producto.')).toBeTruthy();
  });

  it('sin líneas no envía', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await screen.findByRole('combobox', { name: 'Agregar repuesto a la compra' });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    expect(await screen.findByText('Agrega al menos un repuesto.')).toBeTruthy();
    expect(api.requests('POST', '/compras')).toHaveLength(0);
  });

  it('sin compra.confirmar la pantalla no se ofrece', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_PERMISSIONS.filter((p) => p !== 'compra.confirmar'))),
    });
    await openScreen('/compra', 'Compra');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
  });
});
