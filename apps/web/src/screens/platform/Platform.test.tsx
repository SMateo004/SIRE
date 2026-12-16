// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createAppRouter } from '../../app/router';
import { clearAccessToken, getSessionKind } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  stubApi,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

beforeAll(installDialogPolyfill);
beforeEach(() => installFakeLocks());
afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const store = (over: Record<string, unknown> = {}) => ({
  id: '018f0000-0000-7000-8000-0000000000b1',
  name: 'Repuestos Norte',
  slug: 'norte',
  status: 'ACTIVE',
  businessType: 'AUTOPARTS',
  createdAt: '2026-12-01T12:00:00Z',
  branchCount: 1,
  userCount: 2,
  ...over,
});
const detail = `/plataforma/tiendas/${store().id}`;

const platformRoutes = {
  'POST /auth/refresh': () =>
    json({ accessToken: crypto.randomUUID(), scope: 'full', kind: 'platform' }),
  'GET /plataforma/auth/me': () =>
    json({
      user: {
        id: crypto.randomUUID(),
        username: 'jefe',
        fullName: 'Jefe Supremo',
        status: 'ACTIVE',
      },
      sessionId: crypto.randomUUID(),
      scope: 'full',
    }),
  'GET /plataforma/tiendas': () => json({ items: [store()] }),
  [`GET /plataforma/tiendas/${store().id}/sucursales`]: () =>
    json({
      items: [
        { id: crypto.randomUUID(), code: 'C', name: 'Central', isCentral: true, active: true },
      ],
    }),
  [`GET /plataforma/tiendas/${store().id}/usuarios`]: () => json({ items: [] }),
  [`GET /plataforma/tiendas/${store().id}/usuarios/opciones`]: () =>
    json({ roles: [], branches: [] }),
};

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('zona de plataforma', () => {
  it('al recargar sigue en la plataforma, con su menú y sin el de tienda', async () => {
    const api = stubApi(platformRoutes);
    const router = await openScreen('/plataforma', 'Tiendas');
    expect(getSessionKind()).toBe('platform');
    expect(router.state.location.pathname).toBe('/plataforma');
    expect(screen.getByRole('navigation', { name: 'Plataforma' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Mostrador' })).toBeNull();
    expect(await screen.findByText('Repuestos Norte')).toBeTruthy();
    expect(api.requests('GET', '/auth/me')).toHaveLength(0);
  });

  it('una pantalla de tienda no se abre con la sesión de plataforma', async () => {
    stubApi(platformRoutes);
    const router = await openScreen('/venta', 'Tiendas');
    expect(router.state.location.pathname).toBe('/plataforma');
  });

  it('un usuario de tienda no ve la zona de plataforma', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_PERMISSIONS)),
      'GET /cotizaciones': () => json({ items: [] }),
    });
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/plataforma'] }));
    render(<App router={router} />);
    await screen.findByRole('heading', { level: 1, name: 'Inicio' });
    expect(router.state.location.pathname).toBe('/');
    expect(screen.queryByRole('navigation', { name: 'Plataforma' })).toBeNull();
    expect(api.requests('GET', '/plataforma')).toHaveLength(0);
  });

  it('crea una tienda y muestra la contraseña temporal una sola vez', async () => {
    const temporary = crypto.randomUUID();
    const api = stubApi({
      ...platformRoutes,
      'POST /plataforma/tiendas': () =>
        json(
          {
            store: store({ name: 'Sur', slug: 'sur' }),
            admin: { id: crypto.randomUUID(), username: 'dueno' },
            temporaryPassword: temporary,
            expiresAt: '2026-12-20T12:00:00Z',
          },
          201,
        ),
    });
    await openScreen('/plataforma', 'Tiendas');
    click('Crear tienda');
    type('Nombre de la tienda', 'Sur');
    type('Código de tienda', 'sur');
    type('Usuario del administrador', 'dueno');
    type('Nombre completo del administrador', 'Dueño Sur');
    click('Crear');
    expect((await screen.findByTestId('temporary-password')).textContent).toBe(temporary);
    expect(api.requests('POST', '/plataforma/tiendas')[0]!.body).toEqual({
      name: 'Sur',
      slug: 'sur',
      admin: { username: 'dueno', fullName: 'Dueño Sur' },
    });
    click('Ya la anoté');
    await waitFor(() => expect(screen.queryByText(temporary)).toBeNull());
  });

  it('una tienda suspendida se explica y no deja entrar como soporte', async () => {
    stubApi({
      ...platformRoutes,
      'GET /plataforma/tiendas': () => json({ items: [store({ status: 'SUSPENDED' })] }),
    });
    await openScreen(detail, 'Repuestos Norte');
    expect(await screen.findByText(/Tienda suspendida/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Entrar como soporte' }).disabled,
    ).toBe(true);
    expect(screen.getByRole('button', { name: 'Reactivar tienda' })).toBeTruthy();
  });

  it('un error del servidor al suspender se muestra con su mensaje', async () => {
    stubApi({
      ...platformRoutes,
      [`POST /plataforma/tiendas/${store().id}/suspend`]: () =>
        apiError(409, 'X', 'No se puede suspender ahora.'),
    });
    await openScreen(detail, 'Repuestos Norte');
    click('Suspender tienda');
    type('Motivo (obligatorio)', 'falta de pago');
    click('Sí, suspender');
    expect(await screen.findByText('No se puede suspender ahora.')).toBeTruthy();
  });

  it('entra como soporte con motivo, avisa siempre y sale de vuelta a la plataforma', async () => {
    const api = stubApi({
      ...platformRoutes,
      [`POST /plataforma/tiendas/${store().id}/soporte`]: () =>
        json({
          accessToken: crypto.randomUUID(),
          tokenType: 'Bearer',
          expiresIn: 1800,
          scope: 'full',
          kind: 'store',
          store: { id: store().id, name: 'Repuestos Norte', slug: 'norte' },
        }),
      'GET /auth/me': () => json(meBody(ADMIN_PERMISSIONS)),
      'GET /cotizaciones': () => json({ items: [] }),
      'POST /auth/logout': () => new Response(null, { status: 204 }),
    });
    const router = await openScreen(detail, 'Repuestos Norte');
    click('Entrar como soporte');
    type('Motivo (obligatorio)', 'revisar un problema');
    click('Entrar');

    const banner = await screen.findByRole('region', { name: 'Modo soporte' });
    expect(within(banner).getByText(/Estás en soporte de/).textContent).toBe(
      'Estás en soporte de Repuestos Norte',
    );
    expect(router.state.location.pathname).toBe('/');
    expect(screen.queryByRole('button', { name: 'Salir' })).toBeNull();
    expect(api.requests('POST', `/plataforma/tiendas/${store().id}/soporte`)[0]!.body).toEqual({
      reason: 'revisar un problema',
    });

    fireEvent.click(within(banner).getByRole('button', { name: 'Salir del soporte' }));
    await screen.findByRole('heading', { level: 1, name: 'Tiendas' });
    expect(router.state.location.pathname).toBe('/plataforma');
    expect(screen.queryByRole('region', { name: 'Modo soporte' })).toBeNull();
    expect(api.requests('POST', '/auth/logout')).toHaveLength(1);
    expect(api.requests('POST', '/plataforma/auth/logout')).toHaveLength(0);
  });

  it('la auditoría de plataforma dice quién, qué y en qué tienda', async () => {
    stubApi({
      ...platformRoutes,
      'GET /plataforma/auditoria': () =>
        json({
          items: [
            {
              id: crypto.randomUUID(),
              occurredAt: '2026-12-05T12:00:00Z',
              action: 'organization.suspended',
              entityType: 'organization',
              entityId: store().id,
              reason: 'falta de pago',
              details: null,
              admin: { id: crypto.randomUUID(), username: 'jefe' },
              store: { id: store().id, name: 'Repuestos Norte', slug: 'norte' },
            },
          ],
          nextCursor: null,
        }),
    });
    await openScreen('/plataforma/auditoria', 'Auditoría de plataforma');
    const row = (await screen.findByText('organization.suspended')).closest('tr')!;
    expect(row.textContent).toContain('jefe');
    expect(row.textContent).toContain('Repuestos Norte');
    expect(row.textContent).toContain('falta de pago');
  });
});

describe('estado del sistema (plataforma)', () => {
  const status = (over: Record<string, unknown> = {}) => ({
    generatedAt: '2026-12-05T12:00:00Z',
    staleAfterHours: 36,
    verificationStaleAfterDays: 8,
    backup: { state: 'ok', lastAt: '2026-12-05T09:00:00Z', ageHours: 3 },
    verification: { state: 'ok', at: '2026-12-01T22:00:00-04:00' },
    errors: { state: 'ok', count24h: 0, lastAt: null },
    ...over,
  });
  const open = async (response: () => Response) => {
    stubApi({ ...platformRoutes, 'GET /plataforma/sistema/estado': response });
    await openScreen('/plataforma/sistema', 'Estado del sistema');
  };
  const alerts = async () => {
    await screen.findByText('Errores en las últimas 24 horas');
    return screen
      .queryAllByRole('alert')
      .filter((a) => a.textContent)
      .map((a) => [a.getAttribute('data-tone'), a.textContent]);
  };

  it('con todo al día no avisa nada', async () => {
    await open(() => json(status()));
    expect(await alerts()).toEqual([]);
    expect(screen.getByText('Hace 3 h')).toBeTruthy();
  });

  it('avisa el respaldo viejo y la verificación fallida', async () => {
    await open(() =>
      json(
        status({
          backup: { state: 'stale', lastAt: '2026-12-03T09:00:00Z', ageHours: 51 },
          verification: { state: 'failed', at: '2026-12-01T22:00:00-04:00' },
          errors: { state: 'attention', count24h: 3, lastAt: null },
        }),
      ),
    );
    expect((await alerts()).map((a) => a[0])).toEqual(['danger', 'danger']);
    expect(screen.getByText('3 errores del servidor')).toBeTruthy();
  });

  it('sin carpeta de respaldos lo avisa una sola vez', async () => {
    await open(() =>
      json(
        status({
          backup: { state: 'unconfigured', lastAt: null, ageHours: null },
          verification: { state: 'unconfigured', at: null },
        }),
      ),
    );
    expect((await alerts()).map((a) => a[0])).toEqual(['warning']);
  });

  it('si la consulta falla, lo dice', async () => {
    await open(() => apiError(500, 'INTERNAL', 'x'));
    expect(await screen.findByText('No se pudo leer el estado del sistema.')).toBeTruthy();
  });
});
