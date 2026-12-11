// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTokenScope, clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  json,
  meBody,
  openScreen,
  SC1,
  SELLER_PERMISSIONS,
  stubApi,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';
import { tasksFor } from './HomeScreen';

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const quote = (status: 'OPEN' | 'CONVERTED') => ({
  id: crypto.randomUUID(),
  number: 1,
  status,
  createdAt: '2026-12-03T10:00:00-04:00',
  validUntil: '2026-12-18',
  lines: [],
  totals: { gross: '0', discount: '0', total: '0', iva: '0', it: '0' },
});

const report = (closed: boolean) => ({
  date: '2026-12-03',
  branch: { id: SC1.id, name: SC1.name },
  sales: [],
  summary: {
    completedCount: 0,
    completedTotal: '0',
    voidedCount: 0,
    voidedTotal: '0',
    discount: '0',
    iva: '0',
    it: '0',
    belowMinimumCount: 0,
  },
  cashClose: {
    byMethod: [],
    refunds: { count: 0, total: '0' },
    expectedCash: '0',
    close: closed
      ? {
          id: crypto.randomUUID(),
          branchId: SC1.id,
          businessDate: '2026-12-03',
          countedCash: '0',
          expectedCash: '0',
          difference: '0',
          reason: null,
          closedBy: 'admin',
          closedAt: '2026-12-03T20:00:00-04:00',
          supersedesId: null,
          changedSinceClose: false,
        }
      : null,
  },
});

const ADMIN_HOME = [...ADMIN_PERMISSIONS, 'reporte.ver', 'caja.cerrar', 'venta.devolver'];

async function openHome() {
  return openScreen('/', 'Inicio');
}

describe('inicio por tareas', () => {
  it('el vendedor ve sus tareas con el atajo, y a quién pedir una devolución', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /cotizaciones': () =>
        json({ items: [quote('OPEN'), quote('OPEN'), quote('CONVERTED')] }),
    });
    await openHome();

    expect(screen.getByText('Sesión iniciada como', { exact: false }).textContent).toBe(
      'Sesión iniciada como vendedor.ficticio.',
    );
    const tasks = screen.getByRole('list', { name: '¿Qué vas a hacer?' });
    expect(
      within(tasks)
        .getAllByRole('link')
        .map((a) => [a.textContent, a.getAttribute('href')]),
    ).toEqual([
      ['VenderF2', '/venta'],
      ['Buscar un repuestoF3', '/buscar'],
      ['CotizarF4', '/cotizacion'],
      ['Ver el stock', '/stock'],
    ]);
    // La tecla se ve pero no forma parte del nombre del enlace.
    expect(within(tasks).getByRole('link', { name: 'Vender' })).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Atajos del teclado' }).textContent).toBe(
      'F2 venderF3 buscar un repuestoF4 cotizar',
    );
    expect(
      screen.getByText(
        'Para devolver o anular una venta, pide a un administrador: tu usuario no tiene ese permiso.',
      ),
    ).toBeTruthy();

    const pending = await screen.findByRole('list', { name: 'Pendientes de hoy' });
    expect(within(pending).getByRole('link').textContent).toBe(
      '2 cotizaciones abiertas en la sucursal',
    );
    expect(within(pending).getByRole('link').getAttribute('href')).toBe('/cotizacion');
  });

  it('el admin ve la caja de hoy sin cerrar como pendiente, y no el aviso de devoluciones', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_HOME)),
      'GET /cotizaciones': () => json({ items: [] }),
      'GET /reportes/ventas-del-dia': () => json(report(false)),
    });
    await openHome();

    const pending = await screen.findByRole('list', { name: 'Pendientes de hoy' });
    expect(within(pending).getByRole('link', { name: /caja/ }).textContent).toBe(
      'La caja de hoy en Sucursal 1 no está cerrada',
    );
    expect(api.requests('GET', '/reportes/ventas-del-dia')[0]!.path).toContain(
      `branchId=${SC1.id}`,
    );
    expect(screen.queryByText(/pide a un administrador/)).toBeNull();
    expect(tasksFor(ADMIN_HOME)).toEqual([
      '/venta',
      '/buscar',
      '/cotizacion',
      '/productos',
      '/compra',
      '/caja',
      '/ventas',
      '/stock',
      '/configuracion',
    ]);
  });

  it('con la caja cerrada y sin cotizaciones abiertas: nada pendiente', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_HOME)),
      'GET /cotizaciones': () => json({ items: [quote('CONVERTED')] }),
      'GET /reportes/ventas-del-dia': () => json(report(true)),
    });
    await openHome();
    expect(await screen.findByText('Nada pendiente por ahora.')).toBeTruthy();
  });

  it('si los pendientes fallan, lo dice y las tareas siguen', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /cotizaciones': () => apiError(500, 'INTERNAL'),
    });
    await openHome();
    expect(
      await screen.findByText(
        'No se pudieron cargar los pendientes. El resto de la pantalla sigue funcionando.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Vender' })).toBeTruthy();
  });

  it('sin sucursal activa no pide pendientes y dice qué hacer', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS, { activeBranchId: null })),
    });
    await openHome();
    expect(
      screen.getByText('Elige la sucursal activa (arriba) para ver los pendientes de la sucursal.'),
    ).toBeTruthy();
    expect(api.requests('GET', '/cotizaciones')).toHaveLength(0);
  });
});

describe('sesión desde Inicio', () => {
  it('si /auth/me falla lo dice y deja salir', async () => {
    stubApi({ 'GET /auth/me': () => apiError(500, 'INTERNAL') });
    await openHome();
    expect(await screen.findByText('No se pudieron cargar los datos de la sesión.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Salir' })).toBeTruthy();
  });

  it('Salir cierra la sesión en la API y vuelve al login', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /cotizaciones': () => json({ items: [] }),
      'POST /auth/logout': () => new Response(null, { status: 204 }),
    });
    const router = await openHome();

    fireEvent.click(screen.getByRole('button', { name: 'Salir' }));

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
    expect(getTokenScope()).toBeNull();
    expect(api.requests('POST', '/auth/logout')).toHaveLength(1);
  });

  it('si la API no confirma la salida, lo dice y la sesión sigue', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /cotizaciones': () => json({ items: [] }),
      'POST /auth/logout': () => apiError(500, 'INTERNAL'),
    });
    const router = await openHome();

    fireEvent.click(screen.getByRole('button', { name: 'Salir' }));

    expect(
      await screen.findByText('No se pudo cerrar la sesión. Vuelve a intentarlo.'),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/');
    expect(getTokenScope()).toBe('full');
  });
});

describe('estado del sistema', () => {
  it('ya no está en el Inicio de la tienda: es de la plataforma', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody([...ADMIN_HOME, 'configuracion.gestionar'])),
      'GET /cotizaciones': () => json({ items: [] }),
      'GET /reportes/ventas-del-dia': () => json(report(true)),
    });
    await openHome();
    await screen.findByText('Nada pendiente por ahora.');
    expect(screen.queryByRole('region', { name: 'Estado del sistema' })).toBeNull();
    expect(
      api.fetchMock.mock.calls.some(([url]) => typeof url === 'string' && url.includes('sistema')),
    ).toBe(false);
  });
});
