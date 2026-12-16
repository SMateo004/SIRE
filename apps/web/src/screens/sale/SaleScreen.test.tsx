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
});

const bujia = item({ name: 'Bujía iridio Kalmar', price: '50.00' });
const filtro = item({ name: 'Filtro de aceite Ventrix', price: '35.50' });

const sale = (belowMinimum: boolean, number = 7) => ({
  id: crypto.randomUUID(),
  number,
  totals: { gross: '135.50', discount: '0.0000', total: '135.50', iva: '17.6150', it: '4.0650' },
  payment: { method: 'CASH', amount: '150.00', change: '14.50' },
  belowMinimum,
  lines: [],
});

function setUp(permissions: string[], postSale: Handler, extra: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions)),
    'GET /catalog/search': ({ path }) =>
      json(searchBody(path.includes('filtro') ? [filtro] : [bujia])),
    'POST /ventas': postSale,
    ...extra,
  });
}

/** Como en el mostrador: escribir, Enter busca, Enter agrega. */
async function add(text: string) {
  const box = await screen.findByRole('combobox', { name: 'Agregar repuesto' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByRole('listbox');
  fireEvent.keyDown(box, { key: 'Enter' });
}

const lineRows = () =>
  within(screen.getByRole('table', { name: 'Líneas de la venta' }))
    .getAllByRole('row')
    .slice(1)
    .map((r) => r.textContent);

describe('venta rápida', () => {
  it('por teclado: agrega, repetir suma cantidad, F9 cobra y la pantalla queda lista', async () => {
    const api = setUp(SELLER_PERMISSIONS, () => json(sale(false), 201));
    await openScreen('/venta', 'Venta rápida');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('combobox', { name: 'Agregar repuesto' }),
      ),
    );

    await add('bujia');
    await add('bujia');
    await add('filtro');
    expect(lineRows()).toEqual([
      expect.stringContaining('Bujía iridio Kalmar'),
      expect.stringContaining('Filtro de aceite Ventrix'),
    ]);
    expect(screen.getByLabelText<HTMLInputElement>('Cantidad de Bujía iridio Kalmar').value).toBe(
      '2',
    );
    // El total va en dos piezas (rótulo y monto grande) dentro del bloque de cobro.
    const charge = screen.getByRole('region', { name: 'Cobro' });
    expect(within(charge).getByText('Total')).toBeTruthy();
    expect(within(charge).getByText('Bs 135,50')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Monto recibido (Bs)').value).toBe('135,50');
    fireEvent.change(screen.getByLabelText('Monto recibido (Bs)'), {
      target: { value: '150' },
    });
    fireEvent.change(screen.getByLabelText('Forma de pago'), { target: { value: 'QR' } });

    fireEvent.keyDown(document.body, { key: 'F9' });

    expect(await screen.findByText('Venta N.º 7 registrada. Cambio: Bs 14,50.')).toBeTruthy();
    expect(api.requests('POST', '/ventas')[0]!.body).toEqual({
      lines: [
        { productId: bujia.id, quantity: 2 },
        { productId: filtro.id, quantity: 1 },
      ],
      payment: { method: 'QR', amount: '150.00' },
      physicalInvoiceNumber: null,
    });
    expect(screen.queryByRole('table', { name: 'Líneas de la venta' })).toBeNull();
  });

  it('al enfocar «Monto recibido», el total que trae queda seleccionado para reemplazarlo', async () => {
    setUp(SELLER_PERMISSIONS, () => json(sale(false), 201));
    await openScreen('/venta', 'Venta rápida');
    await add('filtro');
    const amount = screen.getByLabelText<HTMLInputElement>('Monto recibido (Bs)');
    expect(amount.value).not.toBe('');

    amount.focus();

    // Todo seleccionado: lo que se escriba reemplaza el total en vez de agregarse detrás.
    expect([amount.selectionStart, amount.selectionEnd]).toEqual([0, amount.value.length]);
  });

  it('después de cobrar, el cursor vuelve a «Agregar repuesto» para la venta siguiente', async () => {
    // Guion de la demo, paso 6: se cobra desde la cantidad de una línea, que desaparece al cobrar;
    // sin esto el cursor quedaba en ninguna parte y el código siguiente no se escribía.
    setUp(SELLER_PERMISSIONS, () => json(sale(false), 201));
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    const quantity = screen.getByLabelText<HTMLInputElement>('Cantidad de Bujía iridio Kalmar');
    quantity.focus();
    fireEvent.keyDown(quantity, { key: 'F9' });

    expect(await screen.findByText(/Venta N\.º 7 registrada/)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('combobox', { name: 'Agregar repuesto' }),
      ),
    );
  });

  it('vacía, guía con los pasos; con líneas, la guía se va; al cobrar, aviso de éxito y guía', async () => {
    setUp(SELLER_PERMISSIONS, () => json(sale(false), 201));
    await openScreen('/venta', 'Venta rápida');
    const guide = 'Todavía no hay repuestos en esta venta.';
    expect(await screen.findByText(guide)).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Atajos del teclado' }).textContent).toBe(
      'Enter agrega el repuesto↑ ↓ recorre las sugerenciasF9 cobra',
    );
    // El total y «Cobrar» están desde el principio, aunque la venta esté vacía.
    const charge = screen.getByRole('region', { name: 'Cobro' });
    expect(within(charge).getByText('Bs 0,00')).toBeTruthy();
    expect(within(charge).getByRole('button', { name: 'Cobrar (F9)' })).toBeTruthy();

    await add('bujia');
    expect(screen.queryByText(guide)).toBeNull();

    fireEvent.keyDown(document.body, { key: 'F9' });

    const notice = await within(charge).findByText(/Venta N\.º 7 registrada/);
    expect(notice.closest('[role="alert"]')?.getAttribute('data-tone')).toBe('success');
    expect(screen.getByText(guide)).toBeTruthy();
  });

  it('quitar una línea y cambiar la cantidad', async () => {
    const api = setUp(SELLER_PERMISSIONS, () => json(sale(false), 201));
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    await add('filtro');
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Bujía iridio Kalmar' }));
    fireEvent.change(screen.getByLabelText('Cantidad de Filtro de aceite Ventrix'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));
    await screen.findByText(/registrada/);
    expect(api.requests('POST', '/ventas')[0]!.body).toMatchObject({
      lines: [{ productId: filtro.id, quantity: 3 }],
    });
  });

  it('bajo el margen con el interruptor apagado: queda registrada y lo alerta', async () => {
    setUp(SELLER_PERMISSIONS, () => json(sale(true, 8), 201));
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));
    expect(
      await screen.findByText(
        'Atención: la venta N.º 8 quedó bajo el margen mínimo. Queda registrada para revisión.',
      ),
    ).toBeTruthy();
  });

  it('interruptor encendido y sin permiso: bloquea y ofrece guardarla como cotización', async () => {
    const quoteId = crypto.randomUUID();
    const api = setUp(
      SELLER_PERMISSIONS,
      () => apiError(403, 'BELOW_MARGIN_AUTHORIZATION_REQUIRED'),
      {
        'POST /cotizaciones': () =>
          json(
            {
              id: quoteId,
              number: 3,
              status: 'OPEN',
              createdAt: '2026-11-21T12:00:00.000Z',
              validUntil: '2026-11-28T12:00:00.000Z',
              totals: { gross: '50', discount: '0', total: '50', iva: '6.5', it: '1.5' },
              lines: [],
            },
            201,
          ),
        'GET /cotizaciones': () => json({ items: [] }),
      },
    );
    const router = await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));

    expect(
      await screen.findByText(
        'La venta queda bajo el margen mínimo y necesita la autorización de un administrador. Guárdala como cotización: un administrador la convierte en venta desde su sesión.',
      ),
    ).toBeTruthy();
    // Las líneas siguen: no se perdió nada.
    expect(lineRows()).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Guardar como cotización' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/cotizacion'));
    expect(router.state.location.search).toEqual({ id: quoteId });
    expect(api.requests('POST', '/cotizaciones')[0]!.body).toEqual({
      lines: [{ productId: bujia.id, quantity: 1 }],
    });
  });

  it('interruptor encendido con venta.bajo_margen: pide el motivo y reintenta con él', async () => {
    const api = setUp(ADMIN_PERMISSIONS, ({ body }) =>
      (body as { belowMarginAuthorization?: unknown }).belowMarginAuthorization
        ? json(sale(true, 9), 201)
        : apiError(422, 'BELOW_MARGIN_REASON_REQUIRED'),
    );
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));

    const dialog = await screen.findByRole('dialog', { name: 'Autorizar venta bajo el margen' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Autorizar y cobrar' }));
    expect(await within(dialog).findByText('Escribe el motivo.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Motivo'), {
      target: { value: 'Cliente mayorista' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Autorizar y cobrar' }));

    expect(
      await screen.findByText(
        'Atención: la venta N.º 9 quedó bajo el margen mínimo. Queda registrada para revisión.',
      ),
    ).toBeTruthy();
    const posts = api.requests('POST', '/ventas');
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toMatchObject({
      belowMarginAuthorization: { reason: 'Cliente mayorista' },
    });
  });

  it('otros errores muestran el mensaje de la API y conservan las líneas', async () => {
    setUp(SELLER_PERMISSIONS, () =>
      apiError(409, 'INSUFFICIENT_STOCK', 'No hay stock suficiente de Bujía iridio Kalmar.'),
    );
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));
    expect(await screen.findByText('No hay stock suficiente de Bujía iridio Kalmar.')).toBeTruthy();
    expect(lineRows()).toHaveLength(1);
  });

  it('un producto sin precio aprobado no se puede agregar a la venta (F13)', async () => {
    const pending = item({ name: 'Bujía platino Kalmar', price: null });
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([pending])),
    });
    await openScreen('/venta', 'Venta rápida');
    const box = await screen.findByRole('combobox', { name: 'Agregar repuesto' });
    fireEvent.change(box, { target: { value: 'bujia platino' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    const option = await screen.findByRole('option', { name: /Bujía platino Kalmar/ });
    expect(option.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.mouseDown(option);
    expect(screen.queryByRole('table', { name: 'Líneas de la venta' })).toBeNull();
  });

  it('sin líneas no cobra', async () => {
    const api = setUp(SELLER_PERMISSIONS, () => json(sale(false), 201));
    await openScreen('/venta', 'Venta rápida');
    await screen.findByRole('combobox', { name: 'Agregar repuesto' });
    fireEvent.keyDown(document.body, { key: 'F9' });
    expect(await screen.findByText('Agrega al menos un repuesto.')).toBeTruthy();
    expect(api.requests('POST', '/ventas')).toHaveLength(0);
  });

  it('sin sucursal activa pide elegirla antes de vender', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS, { activeBranchId: null })),
    });
    await openScreen('/venta', 'Venta rápida');
    expect(await screen.findByText('Elige la sucursal activa para continuar.')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Agregar repuesto' })).toBeNull();
  });
});

describe('venta: reintentos y errores (OLEADA 6)', () => {
  it('tras un bloqueo por margen, un cobro que sí pasa quita el aviso y la opción de cotizar', async () => {
    let attempts = 0;
    setUp(SELLER_PERMISSIONS, () => {
      attempts += 1;
      return attempts === 1
        ? apiError(403, 'BELOW_MARGIN_AUTHORIZATION_REQUIRED')
        : json(sale(false, 12), 201);
    });
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));
    expect(await screen.findByRole('button', { name: 'Guardar como cotización' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));
    expect(await screen.findByText(/Venta N\.º 12 registrada/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Guardar como cotización' })).toBeNull();
  });

  it('si no se puede guardar la cotización, lo dice, conserva las líneas y deja volver a intentar', async () => {
    const api = setUp(
      SELLER_PERMISSIONS,
      () => apiError(403, 'BELOW_MARGIN_AUTHORIZATION_REQUIRED'),
      { 'POST /cotizaciones': () => apiError(500, 'INTERNAL_ERROR', 'Error interno del servidor') },
    );
    await openScreen('/venta', 'Venta rápida');
    await add('bujia');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar (F9)' }));
    const save = await screen.findByRole('button', { name: 'Guardar como cotización' });
    fireEvent.click(save);
    expect(await screen.findByText('Error interno del servidor')).toBeTruthy();
    expect(lineRows()).toHaveLength(1);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Guardar como cotización' }).hasAttribute('disabled'),
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Guardar como cotización' }));
    await waitFor(() => expect(api.requests('POST', '/cotizaciones')).toHaveLength(2));
  });
});
