// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  json,
  meBody,
  openScreen,
  SC1,
  SC2,
  SELLER_PERMISSIONS,
  stubApi,
  type Handler,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';
import { todayInBolivia } from './CashScreen';

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CLOSE = {
  id: '018f0000-0000-7000-8000-0000000000d1',
  branchId: SC1.id,
  businessDate: '2026-11-22',
  expectedCash: '120.00',
  countedCash: '110.00',
  difference: '-10.00',
  reason: 'faltan 10 Bs',
  closedBy: 'admin',
  // 19:30 en Bolivia.
  closedAt: '2026-11-22T23:30:00.000Z',
  supersedesId: null,
  changedSinceClose: false,
};

const report = (overrides: { cost?: string; close?: typeof CLOSE | null } = {}) => ({
  date: '2026-11-22',
  branch: { id: SC1.id, name: SC1.name },
  sales: [
    {
      id: crypto.randomUUID(),
      number: 41,
      status: 'COMPLETED',
      // 10:05 en Bolivia.
      createdAt: '2026-11-22T14:05:00.000Z',
      seller: 'vendedor1',
      total: '200.00',
      belowMinimum: false,
      physicalInvoiceNumber: '000123',
      payments: [{ method: 'CASH', amount: '250.00', change: '50.00' }],
    },
    {
      id: crypto.randomUUID(),
      number: 42,
      status: 'VOIDED',
      createdAt: '2026-11-22T15:30:00.000Z',
      seller: 'vendedor1',
      total: '100.00',
      belowMinimum: true,
      physicalInvoiceNumber: null,
      payments: [{ method: 'QR', amount: '100.00', change: '0.00' }],
    },
  ],
  summary: {
    completedCount: 1,
    completedTotal: '200.00',
    voidedCount: 1,
    voidedTotal: '100.00',
    discount: '0.00',
    iva: '26.00',
    it: '6.00',
    belowMinimumCount: 0,
    ...(overrides.cost !== undefined && { cost: overrides.cost }),
  },
  cashClose: {
    byMethod: [
      {
        method: 'CASH',
        salesCount: 1,
        received: '250.00',
        change: '50.00',
        net: '200.00',
        refunds: '80.00',
      },
      {
        method: 'QR',
        salesCount: 0,
        received: '0.00',
        change: '0.00',
        net: '0.00',
        refunds: '0.00',
      },
      {
        method: 'TRANSFER',
        salesCount: 0,
        received: '0.00',
        change: '0.00',
        net: '0.00',
        refunds: '0.00',
      },
      {
        method: 'CARD',
        salesCount: 0,
        received: '0.00',
        change: '0.00',
        net: '0.00',
        refunds: '0.00',
      },
    ],
    refunds: { count: 1, total: '80.00' },
    expectedCash: '120.00',
    close: overrides.close ?? null,
  },
});

const REPORTER = ['reporte.ver'];

function setUp(
  permissions: string[],
  handler: Handler = () => json(report({ cost: '120.00' })),
  routes: Record<string, Handler> = {},
) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions, { branches: [SC1, SC2] })),
    'GET /reportes/ventas-del-dia': handler,
    ...routes,
  });
}

const CASHIER = ['reporte.ver', 'caja.cerrar'];

const rows = (name: string) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .map((r) => r.textContent);

describe('caja del día', () => {
  it('al abrir: hoy en Bolivia y la sucursal activa, con resumen, caja y ventas', async () => {
    const api = setUp(REPORTER);
    await openScreen('/caja', 'Caja del día');
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    expect(api.requests('GET', '/reportes/ventas-del-dia')[0]!.path).toBe(
      `/reportes/ventas-del-dia?fecha=${todayInBolivia()}&branchId=${SC1.id}`,
    );
    expect(rows('Caja por forma de pago')).toEqual([
      'Forma de pagoVentasRecibidoCambioNetoDevuelto',
      'Efectivo1Bs 250,00Bs 50,00Bs 200,00Bs 80,00',
      'QR0Bs 0,00Bs 0,00Bs 0,00Bs 0,00',
      'Transferencia0Bs 0,00Bs 0,00Bs 0,00Bs 0,00',
      'Tarjeta0Bs 0,00Bs 0,00Bs 0,00Bs 0,00',
    ]);
    expect(screen.getByText('Devoluciones del día: 1, por Bs 80,00.')).toBeTruthy();
    expect(screen.getByText('Efectivo esperado en caja: Bs 120,00')).toBeTruthy();
    expect(rows('Ventas del día')).toEqual([
      'N.ºHoraVendedorPagoFacturaTotalEstado',
      '4110:05vendedor1Efectivo · Bs 250,00000123Bs 200,00Completada',
      '4211:30vendedor1QR · Bs 100,00—Bs 100,00Anulada',
    ]);
    expect(screen.getByText('Completadas: 1, por Bs 200,00.')).toBeTruthy();
    expect(screen.getByText('Anuladas: 1, por Bs 100,00.')).toBeTruthy();
    // Sin caja.cerrar no hay nada que registrar.
    expect(screen.queryByRole('form', { name: 'Cerrar caja' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Cerrar caja|Corregir/ })).toBeNull();
  });

  it('con caja.cerrar: lo contado muestra la diferencia; con diferencia pide motivo y cierra', async () => {
    let closed = false;
    const api = setUp(CASHIER, () => json(report({ close: closed ? CLOSE : null })), {
      'POST /caja/cierres': () => {
        closed = true;
        return json(CLOSE, 201);
      },
    });
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), {
      target: { value: '110' },
    });
    expect(within(form).getByText('Diferencia con lo esperado: Bs -10,00.')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Cerrar caja' }));
    expect(await within(form).findByText('Hay diferencia: escribe el motivo.')).toBeTruthy();
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(0);

    fireEvent.change(
      within(form).getByLabelText('Motivo del cierre (obligatorio si hay diferencia)'),
      {
        target: { value: 'faltan 10 Bs' },
      },
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Cerrar caja' }));
    const summary = await screen.findByRole('group', { name: 'Cierre registrado' });
    expect(api.requests('POST', '/caja/cierres')[0]!.body).toEqual({
      fecha: todayInBolivia(),
      branchId: SC1.id,
      countedCash: '110.00',
      reason: 'faltan 10 Bs',
    });
    expect(
      within(summary).getByText(
        'Caja cerrada por admin a las 19:30: contado Bs 110,00, esperado Bs 120,00, diferencia Bs -10,00.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Cerrar caja' })).toBeNull();
  });

  it('sin diferencia no pide motivo; un importe mal escrito no se envía', async () => {
    const api = setUp(CASHIER, () => json(report()), {
      'POST /caja/cierres': () =>
        json({ ...CLOSE, countedCash: '120.00', difference: '0.00' }, 201),
    });
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), {
      target: { value: '12,345' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Cerrar caja' }));
    expect(
      await within(form).findByText('Escribe el efectivo contado, con hasta 2 decimales.'),
    ).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), {
      target: { value: '120' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Cerrar caja' }));
    await waitFor(() => expect(api.requests('POST', '/caja/cierres')).toHaveLength(1));
    expect(api.requests('POST', '/caja/cierres')[0]!.body).toEqual({
      fecha: todayInBolivia(),
      branchId: SC1.id,
      countedCash: '120.00',
    });
  });

  it('con un cierre: se muestra, avisa si cambió después y corregir manda el cierre que reemplaza', async () => {
    const api = setUp(
      CASHIER,
      () => json(report({ close: { ...CLOSE, changedSinceClose: true } })),
      { 'POST /caja/cierres': () => json({ ...CLOSE, supersedesId: CLOSE.id }, 201) },
    );
    await openScreen('/caja', 'Caja del día');
    const summary = await screen.findByRole('group', { name: 'Cierre registrado' });
    expect(within(summary).getByText('Motivo: faltan 10 Bs')).toBeTruthy();
    expect(within(summary).getByRole('alert').textContent).toContain(
      'Después del cierre hubo ventas o devoluciones',
    );
    expect(screen.queryByRole('form', { name: 'Cerrar caja' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Corregir cierre' }));
    const form = await screen.findByRole('form', { name: 'Corregir el cierre de caja' });
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), {
      target: { value: '120' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Registrar corrección' }));
    expect(await within(form).findByText('Escribe por qué se corrige el cierre.')).toBeTruthy();
    fireEvent.change(
      within(form).getByLabelText('Motivo del cierre (obligatorio si hay diferencia)'),
      {
        target: { value: 'se encontraron' },
      },
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Registrar corrección' }));
    await waitFor(() => expect(api.requests('POST', '/caja/cierres')).toHaveLength(1));
    expect(api.requests('POST', '/caja/cierres')[0]!.body).toEqual({
      fecha: todayInBolivia(),
      branchId: SC1.id,
      countedCash: '120.00',
      reason: 'se encontraron',
      supersedesId: CLOSE.id,
    });
  });

  it('el costo de lo vendido solo con producto.ver_costo, aunque llegara', async () => {
    setUp(REPORTER);
    await openScreen('/caja', 'Caja del día');
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    expect(screen.queryByText(/Costo de lo vendido/)).toBeNull();
    cleanup();
    setUp([...ADMIN_PERMISSIONS, 'reporte.ver']);
    await openScreen('/caja', 'Caja del día');
    expect(await screen.findByText('Costo de lo vendido: Bs 120,00.')).toBeTruthy();
  });

  it('otra fecha y otra sucursal piden otro reporte', async () => {
    const api = setUp(REPORTER);
    await openScreen('/caja', 'Caja del día');
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('Sucursal del reporte'), { target: { value: SC2.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Ver reporte' }));
    await waitFor(() => expect(api.requests('GET', '/reportes/ventas-del-dia')).toHaveLength(2));
    expect(api.requests('GET', '/reportes/ventas-del-dia')[1]!.path).toBe(
      `/reportes/ventas-del-dia?fecha=2026-11-20&branchId=${SC2.id}`,
    );
  });

  it('Imprimir abre el diálogo del navegador', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    setUp(REPORTER);
    await openScreen('/caja', 'Caja del día');
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('un error de la API se muestra', async () => {
    setUp(REPORTER, () => apiError(404, 'NOT_FOUND', 'La sucursal no existe'));
    await openScreen('/caja', 'Caja del día');
    expect(await screen.findByText('La sucursal no existe')).toBeTruthy();
  });

  it('sin reporte.ver no se pide el reporte', async () => {
    const api = setUp(SELLER_PERMISSIONS);
    await openScreen('/caja', 'Caja del día');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
    expect(api.requests('GET', '/reportes/ventas-del-dia')).toHaveLength(0);
  });
});
