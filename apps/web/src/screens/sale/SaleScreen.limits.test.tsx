// @vitest-environment jsdom
// Casos límite de la venta (mutaciones de OLEADA 5): límites de la cantidad, totales por línea, doble F9
// y botón ocupado mientras la API no responde.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  SELLER_PERMISSIONS,
  stubApi,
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

const filtro = item({ name: 'Filtro de aceite Ventrix', price: '35.50' });
const registered = () => ({
  id: crypto.randomUUID(),
  number: 9,
  totals: { gross: '35.50', discount: '0.0000', total: '35.50', iva: '5.0000', it: '1.0000' },
  payment: { method: 'CASH', amount: '35.50', change: '0.00' },
  belowMinimum: false,
  lines: [],
});

async function add(text: string) {
  const box = await screen.findByRole('combobox', { name: 'Agregar repuesto' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByRole('listbox');
  fireEvent.keyDown(box, { key: 'Enter' });
}

describe('venta: límites', () => {
  it('la cantidad acepta de 1 a 9999 y ignora lo demás; el total de la línea sigue a la cantidad', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([filtro])),
    });
    await openScreen('/venta', 'Venta rápida');
    await add('filtro');
    const qty = screen.getByLabelText<HTMLInputElement>('Cantidad de Filtro de aceite Ventrix');
    expect(qty.min).toBe('1');
    expect(qty.step).toBe('1');
    const change = (value: string) => fireEvent.change(qty, { target: { value } });
    const row = () => screen.getAllByRole('row')[1]!;

    change('3');
    expect(qty.value).toBe('3');
    expect(row().textContent).toContain('Bs 106,50');
    change('9999');
    expect(qty.value).toBe('9999');
    expect(row().textContent).toContain('Bs 354.964,50');
    // Fuera de rango: la cantidad anterior se queda.
    change('10000');
    expect(qty.value).toBe('9999');
    change('0');
    expect(qty.value).toBe('9999');
    change('1');
    expect(qty.value).toBe('1');
    expect(row().textContent).toContain('Bs 35,50');
    change('0');
    expect(qty.value).toBe('1');
  });

  it('doble F9: se cobra una vez y el botón queda ocupado hasta que responde la API', async () => {
    let release: () => void = () => undefined;
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([filtro])),
      'POST /ventas': async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return json(registered(), 201);
      },
    });
    await openScreen('/venta', 'Venta rápida');
    await add('filtro');
    fireEvent.keyDown(document.body, { key: 'F9' });
    fireEvent.keyDown(document.body, { key: 'F9' });
    const charge = screen.getByRole('button', { name: /^Cobrar/ });
    await waitFor(() => expect(charge.getAttribute('aria-busy')).toBe('true'));
    fireEvent.click(charge);
    expect(api.requests('POST', '/ventas')).toHaveLength(1);
    release();
    expect(await screen.findByText(/Venta N\.º 9 registrada/)).toBeTruthy();
    expect(api.requests('POST', '/ventas')).toHaveLength(1);
  });
});
