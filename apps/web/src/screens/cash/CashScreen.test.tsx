// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { money } from '@sisrep/shared';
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
import { installDialogPolyfill } from '../../testing/api-stub';
import { todayInBolivia } from './CashScreen';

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
    // Hace de la API: la diferencia se calcula allí, en decimal, y la web solo la muestra.
    'POST /caja/diferencia': async (request) => {
      const body = request.body as { countedCash: string; correcting: boolean };
      const day = (await (await handler(request)).json()) as ReturnType<typeof report>;
      const expected = day.cashClose.expectedCash;
      const difference = money(body.countedCash).minus(money(expected)).toFixed(2);
      return json({
        expectedCash: expected,
        countedCash: body.countedCash,
        difference,
        reasonRequired: difference !== '0.00' || body.correcting,
      });
    },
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
    expect(await within(form).findByText('Diferencia con lo esperado: Bs -10,00.')).toBeTruthy();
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
    // El cierre no se edita: se confirma con el resumen antes de registrarlo.
    const dialog = await screen.findByRole('dialog', { name: /¿Cerrar la caja del/ });
    expect(dialog.textContent).toContain(
      'Contado Bs 110,00, esperado Bs 120,00, diferencia Bs -10,00. El cierre no se edita: si hay un error, se corrige con otro cierre.',
    );
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, cerrar caja' }));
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
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, cerrar caja' }),
    );
    await waitFor(() => expect(api.requests('POST', '/caja/cierres')).toHaveLength(1));
    expect(api.requests('POST', '/caja/cierres')[0]!.body).toEqual({
      fecha: todayInBolivia(),
      branchId: SC1.id,
      countedCash: '120.00',
    });
  });

  it('la diferencia se calcula en decimal, como la API: 100 contra 99,9950 pide motivo (H5)', async () => {
    // expected_cash es numeric(18,4). Con Number la vista previa decía 0,00, no pedía motivo y la API
    // (cash-close.service.ts, en decimal: 0,01) rechazaba el cierre.
    const base = report();
    const api = setUp(CASHIER, () =>
      json({ ...base, cashClose: { ...base.cashClose, expectedCash: '99.9950' } }),
    );
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), {
      target: { value: '100' },
    });
    expect(await within(form).findByText('Diferencia con lo esperado: Bs 0,01.')).toBeTruthy();
    // La cuenta se hizo en la API: la web mandó solo lo contado.
    expect(api.requests('POST', '/caja/diferencia').at(-1)!.body).toMatchObject({
      countedCash: '100.00',
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Cerrar caja' }));
    expect(await within(form).findByText('Hay diferencia: escribe el motivo.')).toBeTruthy();
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(0);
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
    const dialog = await screen.findByRole('dialog', {
      name: '¿Registrar la corrección del cierre?',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, registrar corrección' }));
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

  it('un día sin ventas lo dice y cómo ver otro día', async () => {
    setUp(REPORTER, () => json({ ...report(), sales: [] }));
    await openScreen('/caja', 'Caja del día');
    const empty = await screen.findByText('No hubo ventas ese día.');
    expect(empty.parentElement!.textContent).toContain('cambia la fecha y pulsa «Ver reporte»');
    expect(screen.queryByRole('table', { name: 'Ventas del día' })).toBeNull();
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

// Casos límite que las mutaciones de OLEADA 5 mostraron sin cubrir.
describe('caja: casos límite', () => {
  const fillCounted = (form: HTMLElement, value: string) =>
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), { target: { value } });
  const closeButton = (form: HTMLElement) =>
    within(form).getByRole('button', { name: 'Cerrar caja' });

  it('sin importe válido no se abre el diálogo ni se pide la vista previa; al abrir no hay diálogo', async () => {
    const api = setUp(CASHIER, () => json(report()));
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(closeButton(form));
    expect(await within(form).findByText(/Escribe el efectivo contado/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fillCounted(form, '12,345');
    fireEvent.click(closeButton(form));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Esperar más que la pausa de la vista previa: con un importe inválido no se pide nada.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(api.requests('POST', '/caja/diferencia')).toHaveLength(0);
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(0);
  });

  it('escribir rápido pide una sola vista previa, con lo último escrito', async () => {
    const api = setUp(CASHIER, () => json(report()));
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fillCounted(form, '1');
    fillCounted(form, '12');
    fillCounted(form, '120');
    expect(await within(form).findByText('Diferencia con lo esperado: Bs 0,00.')).toBeTruthy();
    const previews = api.requests('POST', '/caja/diferencia');
    expect(previews).toHaveLength(1);
    expect(previews[0]!.body).toMatchObject({ countedCash: '120.00' });
  });

  it('Cancelar cierra el diálogo y no registra nada', async () => {
    const api = setUp(CASHIER, () => json(report()));
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fillCounted(form, '120');
    fireEvent.click(closeButton(form));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(0);
  });

  it('doble clic en confirmar: un solo cierre, con el botón ocupado; si falla, se puede reintentar', async () => {
    let release: () => void = () => undefined;
    let attempts = 0;
    const api = setUp(CASHIER, () => json(report()), {
      'POST /caja/cierres': async () => {
        attempts += 1;
        if (attempts === 1) await new Promise<void>((resolve) => (release = resolve));
        return attempts === 1
          ? apiError(500, 'INTERNAL_ERROR', 'Error interno del servidor')
          : json({ ...CLOSE, countedCash: '120.00', difference: '0.00' }, 201);
      },
    });
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fillCounted(form, '120');
    fireEvent.click(closeButton(form));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Sí, cerrar caja' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(api.requests('POST', '/caja/cierres')).toHaveLength(1));
    // Mientras la API no responde, el botón está ocupado.
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    expect(confirm.hasAttribute('disabled')).toBe(true);
    release();
    // Falló: el diálogo se cierra, el botón del formulario vuelve a estar libre y el aviso se ve.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      (await screen.findAllByRole('alert')).some((a) => /Error interno/.test(a.textContent ?? '')),
    ).toBe(true);
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(1);
    // El reintento sí se envía (la guarda de doble clic se libera al terminar).
    fireEvent.click(closeButton(form));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, cerrar caja' }),
    );
    await waitFor(() => expect(api.requests('POST', '/caja/cierres')).toHaveLength(2));
  });

  it('el motivo admite hasta 500 caracteres', async () => {
    setUp(CASHIER, () => json(report()));
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    expect(
      within(form)
        .getByLabelText('Motivo del cierre (obligatorio si hay diferencia)')
        .getAttribute('maxlength'),
    ).toBe('500');
  });

  it('un cierre que corrige a otro lo dice; uno normal no', async () => {
    setUp(CASHIER, () =>
      json(report({ close: { ...CLOSE, supersedesId: CLOSE.id } as unknown as typeof CLOSE })),
    );
    await openScreen('/caja', 'Caja del día');
    const summary = await screen.findByRole('group', { name: 'Cierre registrado' });
    expect(within(summary).getByText('Este cierre corrige uno anterior.')).toBeTruthy();
    cleanup();
    setUp(CASHIER, () => json(report({ close: CLOSE })));
    await openScreen('/caja', 'Caja del día');
    const plain = await screen.findByRole('group', { name: 'Cierre registrado' });
    expect(within(plain).queryByText('Este cierre corrige uno anterior.')).toBeNull();
  });

  it('sin sucursal activa elige la primera de la lista; sin sucursales no hay selector', async () => {
    const two = stubApi({
      'GET /auth/me': () => json(meBody(REPORTER, { activeBranchId: null, branches: [SC1, SC2] })),
      'GET /reportes/ventas-del-dia': () => json(report()),
    });
    await openScreen('/caja', 'Caja del día');
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    expect(two.requests('GET', '/reportes/ventas-del-dia')[0]!.path).toContain(
      `branchId=${SC1.id}`,
    );
    expect(screen.getByLabelText<HTMLSelectElement>('Sucursal del reporte').value).toBe(SC1.id);
    cleanup();
    stubApi({
      'GET /auth/me': () => json(meBody(REPORTER, { activeBranchId: null, branches: [] })),
      'GET /reportes/ventas-del-dia': () => json(report()),
    });
    await openScreen('/caja', 'Caja del día');
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    expect(screen.queryByLabelText('Sucursal del reporte')).toBeNull();
  });

  it('mientras carga el reporte, el botón Ver reporte está ocupado; al terminar, libre', async () => {
    let release: () => void = () => undefined;
    setUp(REPORTER, async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return json(report());
    });
    await openScreen('/caja', 'Caja del día');
    const show = await screen.findByRole('button', { name: 'Ver reporte' });
    await waitFor(() => expect(show.getAttribute('aria-busy')).toBe('true'));
    release();
    await screen.findByRole('table', { name: 'Caja por forma de pago' });
    await waitFor(() => expect(show.getAttribute('aria-busy')).toBeNull());
  });
});

describe('caja: más casos límite (OLEADA 6)', () => {
  const fillCounted = (form: HTMLElement, value: string) =>
    fireEvent.change(within(form).getByLabelText('Efectivo contado (Bs)'), { target: { value } });
  const closeButton = (form: HTMLElement) =>
    within(form).getByRole('button', { name: 'Cerrar caja' });

  it('con diferencia y sin motivo se avisa y NO se abre la confirmación', async () => {
    const api = setUp(CASHIER, () => json(report()));
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fillCounted(form, '100');
    expect(await within(form).findByText('Diferencia con lo esperado: Bs -20,00.')).toBeTruthy();
    fireEvent.click(closeButton(form));
    expect(await within(form).findByText('Hay diferencia: escribe el motivo.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.requests('POST', '/caja/cierres')).toHaveLength(0);
  });

  it('la vista previa de un importe anterior que llega tarde no pisa la del importe actual', async () => {
    let release: () => void = () => undefined;
    let calls = 0;
    const api = setUp(CASHIER, () => json(report()), {
      'POST /caja/diferencia': async (request) => {
        const body = request.body as { countedCash: string };
        calls += 1;
        if (calls === 1) await new Promise<void>((resolve) => (release = resolve));
        const difference = money(body.countedCash).minus(money('120.00')).toFixed(2);
        return json({
          expectedCash: '120.00',
          countedCash: body.countedCash,
          difference,
          reasonRequired: difference !== '0.00',
        });
      },
    });
    await openScreen('/caja', 'Caja del día');
    const form = await screen.findByRole('form', { name: 'Cerrar caja' });
    fillCounted(form, '100');
    await waitFor(() => expect(api.requests('POST', '/caja/diferencia')).toHaveLength(1));
    fillCounted(form, '110');
    expect(await within(form).findByText('Diferencia con lo esperado: Bs -10,00.')).toBeTruthy();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(form).queryByText('Diferencia con lo esperado: Bs -20,00.')).toBeNull();
    expect(within(form).getByText('Diferencia con lo esperado: Bs -10,00.')).toBeTruthy();
  });
});
