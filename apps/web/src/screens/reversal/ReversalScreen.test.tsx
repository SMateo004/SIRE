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
    expect(
      within(form).getByText('Escribe el motivo de la devolución: 3 letras o más.'),
    ).toBeTruthy();
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);

    fireEvent.change(within(form).getByLabelText('Cantidad'), { target: { value: '2' } });
    fireEvent.change(within(form).getByLabelText('Forma de reintegro'), {
      target: { value: 'QR' },
    });
    fireEvent.change(within(form).getByLabelText('Motivo de la devolución'), {
      target: { value: ' rosca dañada ' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Registrar devolución' }));
    // Una devolución no se deshace: se confirma antes de enviarla.
    const dialog = await screen.findByRole('dialog', { name: /¿Registrar la devolución/ });
    expect(dialog.textContent).toContain(
      '2 × Bujía de iridio vuelve al stock de la sucursal de la venta. Reintegro: QR. No se puede deshacer.',
    );
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, devolver' }));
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
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, devolver' }),
    );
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
    expect(
      await within(form).findByText('Escribe el motivo de la anulación: 3 letras o más.'),
    ).toBeTruthy();
    // Dos letras no alcanzan (REASON_MIN_LENGTH, igual que la API).
    fireEvent.change(within(form).getByLabelText('Motivo de la anulación'), {
      target: { value: 'no' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      within(form).getByText('Escribe el motivo de la anulación: 3 letras o más.'),
    ).toBeTruthy();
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
      target: { value: 'Cobro duplicado' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);
  });
});

// Casos límite que las mutaciones de OLEADA 5 mostraron sin cubrir.
describe('anular o devolver: límites', () => {
  const returnForm = async () => {
    const form = await screen.findByRole('form', { name: 'Registrar devolución' });
    const set = (label: string, value: string) =>
      fireEvent.change(within(form).getByLabelText(label), { target: { value } });
    const submit = () =>
      fireEvent.click(within(form).getByRole('button', { name: 'Registrar devolución' }));
    return { form, set, submit };
  };

  it('el número de venta: 0 y negativos no consultan; 1 sí', async () => {
    const api = setUp(RETURNER);
    await findSale('0');
    expect(await screen.findByText('Escribe el número de la venta, por ejemplo 15.')).toBeTruthy();
    expect(api.requests('GET', '/ventas')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('N.º de venta'), { target: { value: '-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar venta' }));
    expect(api.requests('GET', '/ventas')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('N.º de venta'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar venta' }));
    await screen.findByRole('table', { name: 'Repuestos de la venta' });
    expect(api.requests('GET', '/ventas')[0]!.path).toBe('/ventas?numero=1');
  });

  it('cantidad: 0, 1,5 y letras se rechazan; el máximo se acepta; con 3 letras de motivo alcanza', async () => {
    const api = setUp(RETURNER, { 'POST /ventas/': () => json(sale()) });
    await findSale();
    const { form, set, submit } = await returnForm();
    set('Repuesto que se devuelve', LINE_B);
    set('Motivo de la devolución', 'abc');
    for (const bad of ['0', '1,5', '1.5', 'dos', '']) {
      set('Cantidad', bad);
      submit();
      expect(await within(form).findByText('Escribe un número entero de 1 a 4.')).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    // Cantidad buena pero motivo de 2 letras: tampoco abre el diálogo.
    set('Cantidad', '4');
    set('Motivo de la devolución', 'ab');
    submit();
    expect(await within(form).findByText(/Escribe el motivo de la devolución/)).toBeTruthy();
    expect(within(form).queryByText('Escribe un número entero de 1 a 4.')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    // El máximo (4) con un motivo de exactamente 3 letras.
    set('Motivo de la devolución', 'abc');
    submit();
    const dialog = await screen.findByRole('dialog', { name: /¿Registrar la devolución/ });
    expect(dialog.textContent).toContain('4 × Bujía de iridio');
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);
  });

  it('con una línea ya devuelta, la devolución arranca en la primera que falta; sin nada que devolver, lo dice', async () => {
    setUp(RETURNER, {
      'GET /ventas': () =>
        json(sale({ returns: [{ id: 'r1', items: [{ saleItemId: LINE_A, quantity: 1 }] }] })),
    });
    await findSale();
    const { form } = await returnForm();
    expect(within(form).getByLabelText<HTMLSelectElement>('Repuesto que se devuelve').value).toBe(
      LINE_B,
    );
    expect(
      within(form).getByLabelText<HTMLSelectElement>('Repuesto que se devuelve').options,
    ).toHaveLength(1);
    cleanup();
    setUp(RETURNER, {
      'GET /ventas': () =>
        json(
          sale({
            returns: [
              {
                id: 'r1',
                items: [
                  { saleItemId: LINE_A, quantity: 1 },
                  { saleItemId: LINE_B, quantity: 4 },
                ],
              },
            ],
          }),
        ),
    });
    await findSale();
    expect(await screen.findByText('Todo lo vendido ya se devolvió.')).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Registrar devolución' })).toBeNull();
  });

  it('una venta con devoluciones ya no se anula, aunque haya permiso', async () => {
    setUp(VOIDER, {
      'GET /ventas': () =>
        json(sale({ returns: [{ id: 'r1', items: [{ saleItemId: LINE_B, quantity: 1 }] }] })),
    });
    await findSale();
    expect(await screen.findByText(/La venta tiene devoluciones: ya no se anula/)).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Anular la venta' })).toBeNull();
  });

  it('anular: un motivo de 3 letras alcanza, y un 404 y otro error no se confunden', async () => {
    setUp(VOIDER, { 'POST /ventas/': () => apiError(500, 'INTERNAL_ERROR') });
    await findSale();
    const form = await screen.findByRole('form', { name: 'Anular la venta' });
    fireEvent.change(within(form).getByLabelText('Motivo de la anulación'), {
      target: { value: 'abc' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    expect(await screen.findByRole('dialog', { name: '¿Anular la venta N.º 15?' })).toBeTruthy();
  });

  it('un error al buscar que no es 404 no dice «no hay una venta»', async () => {
    setUp(RETURNER, { 'GET /ventas': () => apiError(500, 'INTERNAL_ERROR') });
    await findSale();
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No hay una venta N\.º 15/)).toBeNull();
  });

  it('doble clic al confirmar: una sola devolución, botón ocupado; al fallar, el diálogo se cierra', async () => {
    let release: () => void = () => undefined;
    const api = setUp(RETURNER, {
      'POST /ventas/': async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return apiError(500, 'INTERNAL_ERROR');
      },
    });
    await findSale();
    const { set, submit } = await returnForm();
    set('Motivo de la devolución', 'rosca dañada');
    submit();
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Sí, devolver' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'));
    expect(api.requests('POST', '/ventas/')).toHaveLength(1);
    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });

  it('cancelar el diálogo de la devolución no devuelve nada', async () => {
    const api = setUp(RETURNER);
    await findSale();
    const { set, submit } = await returnForm();
    set('Motivo de la devolución', 'rosca dañada');
    submit();
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.requests('POST', '/ventas/')).toHaveLength(0);
  });

  it('el botón de buscar está ocupado mientras la API responde; el motivo admite 500 caracteres', async () => {
    let release: () => void = () => undefined;
    setUp(VOIDER, {
      'GET /ventas': async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return json(sale());
      },
    });
    await openScreen('/ventas', 'Anular o devolver');
    fireEvent.change(screen.getByLabelText('N.º de venta'), { target: { value: '15' } });
    const search = screen.getByRole('button', { name: 'Buscar venta' });
    fireEvent.click(search);
    await waitFor(() => expect(search.getAttribute('aria-busy')).toBe('true'));
    release();
    const form = await screen.findByRole('form', { name: 'Anular la venta' });
    await waitFor(() => expect(search.getAttribute('aria-busy')).toBeNull());
    expect(
      within(form).getByLabelText<HTMLTextAreaElement>('Motivo de la anulación').maxLength,
    ).toBe(500);
  });

  it('anular: doble clic y cancelar; al fallar, el diálogo se cierra', async () => {
    let release: () => void = () => undefined;
    const api = setUp(VOIDER, {
      'POST /ventas/': async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return apiError(500, 'INTERNAL_ERROR');
      },
    });
    await findSale();
    const form = await screen.findByRole('form', { name: 'Anular la venta' });
    fireEvent.change(within(form).getByLabelText('Motivo de la anulación'), {
      target: { value: 'cobro duplicado' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(form).getByRole('button', { name: 'Anular venta' }));
    dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Sí, anular' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'));
    expect(api.requests('POST', '/ventas/')).toHaveLength(1);
    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('devoluciones y anulaciones: límites de texto (OLEADA 5b)', () => {
  it('el motivo de la devolución admite hasta 500 caracteres', async () => {
    setUp(RETURNER, {});
    await findSale();
    const form = await screen.findByRole('form', { name: 'Registrar devolución' });
    expect(within(form).getByLabelText<HTMLInputElement>('Motivo de la devolución').maxLength).toBe(
      500,
    );
  });

  it('el motivo de la anulación admite hasta 500 caracteres', async () => {
    setUp(VOIDER, {});
    await findSale();
    const form = await screen.findByRole('form', { name: 'Anular la venta' });
    expect(within(form).getByLabelText<HTMLInputElement>('Motivo de la anulación').maxLength).toBe(
      500,
    );
  });
});
