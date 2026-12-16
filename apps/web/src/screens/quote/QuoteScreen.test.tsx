// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  SELLER_PERMISSIONS,
  stubApi,
  type Handler,
} from '../../testing/api-stub';
import { item, searchBody } from '../../testing/catalog-fixtures';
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

const bujia = item({ name: 'Bujía iridio Kalmar', price: '50.00' });
const QUOTE_ID = '018f0000-0000-7000-8000-00000000cafe';

const quote = (status: 'OPEN' | 'CONVERTED' = 'OPEN') => ({
  id: QUOTE_ID,
  number: 3,
  status,
  branchId: crypto.randomUUID(),
  sellerUserId: crypto.randomUUID(),
  createdAt: '2026-11-21T14:30:00.000Z',
  validUntil: '2026-11-28T14:30:00.000Z',
  ivaRate: '0.1300',
  itRate: '0.0300',
  totals: { gross: '100.00', discount: '0.00', total: '100.00', iva: '13.00', it: '3.00' },
  lines: [
    {
      productId: bujia.id,
      sku: bujia.sku,
      name: 'Bujía iridio Kalmar',
      quantity: 2,
      unitPrice: '50.00',
      gross: '100.00',
      discount: '0.00',
      net: '100.00',
      iva: '13.00',
      it: '3.00',
    },
  ],
  saleId: null,
});

const sale = (belowMinimum: boolean) => ({
  id: crypto.randomUUID(),
  number: 12,
  totals: { gross: '100', discount: '0', total: '100', iva: '13', it: '3' },
  payment: { method: 'CASH', amount: '100.00', change: '0.00' },
  belowMinimum,
  lines: [],
});

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions)),
    'GET /catalog/search': () => json(searchBody([bujia])),
    'GET /cotizaciones': () => json({ items: [quote()] }),
    [`GET /cotizaciones/${QUOTE_ID}`]: () => json(quote()),
    ...routes,
  });
}

describe('cotización', () => {
  it('se arma por teclado, se guarda y abre su vista imprimible', async () => {
    const api = setUp(SELLER_PERMISSIONS, { 'POST /cotizaciones': () => json(quote(), 201) });
    const router = await openScreen('/cotizacion', 'Cotización');
    const box = await screen.findByRole('combobox', { name: 'Agregar repuesto' });
    fireEvent.change(box, { target: { value: 'bujia' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('listbox');
    fireEvent.keyDown(box, { key: 'Enter' });
    // Agregar el mismo repuesto otra vez suma una unidad.
    fireEvent.change(box, { target: { value: 'bujia' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('listbox');
    fireEvent.keyDown(box, { key: 'Enter' });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar cotización' }));

    await waitFor(() => expect(router.state.location.search).toEqual({ id: QUOTE_ID }));
    const doc = await screen.findByRole('article', { name: 'Cotización N.º 3' });
    expect(
      within(doc)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual([
      'RepuestoCantidadPrecio unitarioImporte',
      `Bujía iridio Kalmar${bujia.sku}2Bs 50,00Bs 100,00`,
    ]);
    expect(within(doc).getByText('Total: Bs 100,00')).toBeTruthy();
    expect(within(doc).getByText('Válida hasta el 28/11/2026.')).toBeTruthy();
    expect(within(doc).getByText('Precios en bolivianos. No es una factura.')).toBeTruthy();
    expect(api.requests('POST', '/cotizaciones')[0]!.body).toEqual({
      lines: [{ productId: bujia.id, quantity: 2 }],
    });
  });

  it('vacía, guía y muestra los atajos; F9 guarda como el botón', async () => {
    const api = setUp(SELLER_PERMISSIONS, { 'POST /cotizaciones': () => json(quote(), 201) });
    const router = await openScreen('/cotizacion', 'Cotización');
    expect(screen.getByText('Todavía no hay repuestos en esta cotización.')).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Atajos del teclado' }).textContent).toBe(
      'Enter agrega el repuesto↑ ↓ recorre las sugerenciasF9 guarda la cotización',
    );
    const box = await screen.findByRole('combobox', { name: 'Agregar repuesto' });
    fireEvent.change(box, { target: { value: 'bujia' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('listbox');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.queryByText('Todavía no hay repuestos en esta cotización.')).toBeNull();

    fireEvent.keyDown(box, { key: 'F9' });

    await waitFor(() => expect(router.state.location.search).toEqual({ id: QUOTE_ID }));
    expect(api.requests('POST', '/cotizaciones')).toHaveLength(1);
  });

  it('Imprimir abre el diálogo de impresión del navegador', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    setUp(SELLER_PERMISSIONS);
    await openScreen(`/cotizacion?id=${QUOTE_ID}`, 'Cotización');
    await screen.findByRole('article', { name: 'Cotización N.º 3' });
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('lista las cotizaciones de la sucursal y abre una', async () => {
    setUp(SELLER_PERMISSIONS);
    const router = await openScreen('/cotizacion', 'Cotización');
    const list = await screen.findByRole('list', { name: 'Cotizaciones de la sucursal' });
    fireEvent.click(within(list).getByRole('button', { name: 'Abrir N.º 3' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ id: QUOTE_ID }));
    await screen.findByRole('article', { name: 'Cotización N.º 3' });
  });

  it('un admin la convierte en venta: si queda bajo el margen pide el motivo', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [`POST /cotizaciones/${QUOTE_ID}/convertir`]: ({ body }) =>
        (body as { belowMarginAuthorization?: unknown }).belowMarginAuthorization
          ? json(sale(true))
          : apiError(422, 'BELOW_MARGIN_REASON_REQUIRED'),
    });
    await openScreen(`/cotizacion?id=${QUOTE_ID}`, 'Cotización');
    await screen.findByRole('article', { name: 'Cotización N.º 3' });
    expect(screen.getByLabelText<HTMLInputElement>('Monto recibido (Bs)').value).toBe('100,00');

    fireEvent.click(screen.getByRole('button', { name: 'Convertir en venta' }));
    const dialog = await screen.findByRole('dialog', { name: 'Autorizar venta bajo el margen' });
    fireEvent.change(within(dialog).getByLabelText('Motivo'), {
      target: { value: 'Autorizado por gerencia' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Autorizar y cobrar' }));

    expect(
      await screen.findByText(
        'Atención: la venta N.º 12 quedó bajo el margen mínimo. Queda registrada para revisión.',
      ),
    ).toBeTruthy();
    const posts = api.requests('POST', `/cotizaciones/${QUOTE_ID}/convertir`);
    expect(posts.map((p) => p.body)).toEqual([
      { payment: { method: 'CASH', amount: '100.00' }, physicalInvoiceNumber: null },
      {
        payment: { method: 'CASH', amount: '100.00' },
        physicalInvoiceNumber: null,
        belowMarginAuthorization: { reason: 'Autorizado por gerencia' },
      },
    ]);
  });

  it('un vendedor sin permiso ve que hace falta un administrador', async () => {
    setUp(SELLER_PERMISSIONS, {
      [`POST /cotizaciones/${QUOTE_ID}/convertir`]: () =>
        apiError(403, 'BELOW_MARGIN_AUTHORIZATION_REQUIRED'),
    });
    await openScreen(`/cotizacion?id=${QUOTE_ID}`, 'Cotización');
    await screen.findByRole('article', { name: 'Cotización N.º 3' });
    fireEvent.click(screen.getByRole('button', { name: 'Convertir en venta' }));
    expect(
      await screen.findByText(
        'La cotización N.º 3 queda bajo el margen mínimo: pide a un administrador que la convierta en venta desde su sesión.',
      ),
    ).toBeTruthy();
  });

  it('una cotización ya convertida no se vuelve a convertir', async () => {
    setUp(SELLER_PERMISSIONS, {
      [`GET /cotizaciones/${QUOTE_ID}`]: () => json(quote('CONVERTED')),
    });
    await openScreen(`/cotizacion?id=${QUOTE_ID}`, 'Cotización');
    await screen.findByRole('article', { name: 'Cotización N.º 3' });
    expect(screen.getByText('Ya se convirtió en venta.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Convertir en venta' })).toBeNull();
  });
});
