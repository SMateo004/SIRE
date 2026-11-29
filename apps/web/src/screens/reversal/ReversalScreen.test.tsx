// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  SC1,
  SELLER_PERMISSIONS,
  stubApi,
  type Handler,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

beforeEach(() => {
  installFakeLocks();
  installDialogPolyfill();
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SALE_ID = '018f0000-0000-7000-8000-0000000000f1';
const LINE_A = '018f0000-0000-7000-8000-0000000000f2';
const LINE_B = '018f0000-0000-7000-8000-0000000000f3';
const LOC_A = '018f0000-0000-7000-8000-0000000000f4';
const LOC_B = '018f0000-0000-7000-8000-0000000000f5';

type Ret = { id: string; items: { saleItemId: string; quantity: number }[] };

const sale = (overrides: { status?: 'COMPLETED' | 'VOIDED'; returns?: Ret[] } = {}) => ({
  id: SALE_ID,
  number: 15,
  status: overrides.status ?? 'COMPLETED',
  branchId: SC1.id,
  createdAt: '2026-11-26T14:41:00.000Z',
  totals: { gross: '512.0000', discount: '0.0000', total: '512.0000', iva: '0', it: '0' },
  payment: { method: 'CASH', amount: '512.0000', change: '0.0000' },
  voided:
    overrides.status === 'VOIDED'
      ? { reason: 'cobro duplicado', at: '2026-11-26T15:00:00.000Z' }
      : null,
  lines: [
    {
      id: LINE_A,
      productId: 'p-a',
      sku: 'FIL-001',
      name: 'Filtro de aceite',
      quantity: 1,
      locationId: LOC_A,
      unitPrice: '68.0000',
      net: '68.0000',
    },
    {
      id: LINE_B,
      productId: 'p-b',
      sku: 'BUJ-001',
      name: 'Bujía de iridio',
      quantity: 4,
      locationId: LOC_B,
      unitPrice: '111.0000',
      net: '444.0000',
    },
  ],
  returns: (overrides.returns ?? []).map((r) => ({
    ...r,
    reason: 'rosca dañada',
    createdAt: '2026-11-26T15:10:00.000Z',
    refundTotal: '111.0000',
    refundMethod: 'QR',
  })),
});

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions)),
    'GET /ventas': () => json(sale()),
    ...routes,
  });
}

async function findSale(number = '15') {
  await openScreen('/ventas', 'Anular o devolver');
  fireEvent.change(screen.getByLabelText('N.º de venta'), { target: { value: number } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar venta' }));
}

const RETURNER = [...SELLER_PERMISSIONS, 'venta.devolver'];
const VOIDER = [...SELLER_PERMISSIONS, 'venta.anular'];

describe('anular o devolver', () => {
  it('busca la venta por número y muestra sus líneas con lo ya devuelto', async () => {
    const api = setUp(RETURNER, {
      'GET /ventas': () =>
        json(sale({ returns: [{ id: 'r1', items: [{ saleItemId: LINE_B, quantity: 1 }] }] })),
    });
    await findSale();
    const table = await screen.findByRole('table', { name: 'Repuestos de la venta' });
    expect(api.requests('GET', '/ventas')[0]!.path).toBe('/ventas?numero=15');
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual([
      'RepuestoVendidosDevueltosPrecioImporte',
      'Filtro de aceiteFIL-00110Bs 68,00Bs 68,00',
      'Bujía de iridioBUJ-00141Bs 111,00Bs 444,00',
    ]);
    expect(
      within(screen.getByRole('list', { name: 'Devoluciones de la venta' })).getByText(
        /Bs 111,00 en qr · rosca dañada/,
      ),
    ).toBeTruthy();
    // Con devoluciones ya no se anula, y sin venta.anular tampoco aparece el formulario.
    expect(screen.queryByRole('form', { name: 'Anular la venta' })).toBeNull();
  });

  it('un número inválido no consulta; uno que no existe avisa en español', async () => {
    const api = setUp(RETURNER, { 'GET /ventas': () => apiError(404, 'SALE_NOT_FOUND') });
    await findSale('abc');
    expect(await screen.findByText('Escribe el número de la venta, por ejemplo 15.')).toBeTruthy();
    expect(api.requests('GET', '/ventas')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('N.º de venta'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar venta' }));
    expect(await screen.findByText('No hay una venta N.º 99 en tus sucursales.')).toBeTruthy();
  });

  it('devolver: pide motivo y cantidad válida; manda la línea, su ubicación y la forma de reintegro', async () => {
    const api = setUp(RETURNER, {
      'POST /ventas/': () =>
        json(sale({ returns: [{ id: 'r1', items: [{ saleItemId: LINE_B, quantity: 2 }] }] })),
    });
    await findSale();
    const form = await screen.findByRole('form', { name: 'Registrar devolución' });
    fireEvent.change(within(form).getByLabelText('Repuesto que se devuelve'), {
      target: { value: LINE_B },
    });
    fireEvent.change(within(form).getByLabelText('Cantidad'), { target: { value: '5' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Registrar devolución' }));
    expect(await within(form).findByText('Escribe un número entero de 1 a 4.')).toBeTruthy();
    expect(within(form).getByText('Escribe el motivo de la devolución.')).toBeTruthy();
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);

    fireEvent.change(within(form).getByLabelText('Cantidad'), { target: { value: '2' } });
    fireEvent.change(within(form).getByLabelText('Forma de reintegro'), {
      target: { value: 'QR' },
    });
    fireEvent.change(within(form).getByLabelText('Motivo de la devolución'), {
      target: { value: ' rosca dañada ' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Registrar devolución' }));
    expect(await screen.findByText('Devolución registrada: Bs 111,00 a reintegrar.')).toBeTruthy();
    const [sent] = api.requests('POST', '/ventas/');
    expect(sent!.path).toBe(`/ventas/${SALE_ID}/devolver`);
    expect(sent!.body).toEqual({
      items: [{ saleItemId: LINE_B, quantity: 2 }],
      reason: 'rosca dañada',
      branchId: SC1.id,
      locationId: LOC_B,
      refundMethod: 'QR',
    });
  });

  it('el error de la API se muestra tal cual', async () => {
    setUp(RETURNER, {
      'POST /ventas/': () => apiError(409, 'RETURN_LOCATION_MISMATCH', 'La ubicación no es esa.'),
    });
    await findSale();
    const form = await screen.findByRole('form', { name: 'Registrar devolución' });
    fireEvent.change(within(form).getByLabelText('Motivo de la devolución'), {
      target: { value: 'falla' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Registrar devolución' }));
    expect(await screen.findByText('La ubicación no es esa.')).toBeTruthy();
  });

  it('anular: pide motivo, confirma en un diálogo y muestra la venta anulada', async () => {
    const api = setUp(VOIDER, {
      'POST /ventas/': () => json(sale({ status: 'VOIDED' })),
    });
    await findSale();
    const form = await screen.findByRole('form', { name: 'Anular la venta' });
    // Sin venta.devolver no aparece el formulario de devolución.
    expect(screen.queryByRole('form', { name: 'Registrar devolución' })).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    expect(await within(form).findByText('Escribe el motivo de la anulación.')).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Motivo de la anulación'), {
      target: { value: 'cobro duplicado' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Anular la venta N.º 15?' });
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, anular' }));
    expect(await screen.findByText('Venta N.º 15 anulada.')).toBeTruthy();
    expect(api.requests('POST', '/ventas/')[0]).toMatchObject({
      path: `/ventas/${SALE_ID}/anular`,
      body: { reason: 'cobro duplicado' },
    });
    expect(screen.getByText('Anulada: cobro duplicado. No admite devoluciones.')).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Anular la venta' })).toBeNull();
  });

  it('cancelar el diálogo no anula', async () => {
    const api = setUp(VOIDER);
    await findSale();
    const form = await screen.findByRole('form', { name: 'Anular la venta' });
    fireEvent.change(within(form).getByLabelText('Motivo de la anulación'), {
      target: { value: 'x' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);
  });
});
