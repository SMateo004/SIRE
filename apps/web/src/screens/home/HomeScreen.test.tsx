// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createAppRouter } from '../../app/router';
import { clearAccessToken, getTokenScope } from '../../session/access-token';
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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

const fullSession = () =>
  json({ accessToken: crypto.randomUUID(), tokenType: 'Bearer', expiresIn: 600, scope: 'full' });

/** Al abrir, la sesión es full; /auth/me y /auth/logout responden con lo indicado. */
function stubApi(
  me: () => Response,
  logout: () => Response = () => new Response(null, { status: 204 }),
) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
    const url = urlOf(input);
    if (url.endsWith('/auth/refresh')) return Promise.resolve(fullSession());
    if (url.endsWith('/auth/logout')) return Promise.resolve(logout());
    return Promise.resolve(me());
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function meOf(username: string, permissions?: string[]) {
  return json({
    ...(permissions && { permissions, branches: [] }),
    user: { id: crypto.randomUUID(), username, status: 'ACTIVE' },
    organizationId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    activeBranchId: null,
    accessibleBranchIds: [],
    scope: 'full',
  });
}

async function openHome() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
  render(<App router={router} />);
  await screen.findByRole('heading', { name: 'Inicio' });
  return router;
}

describe('inicio', () => {
  it('muestra el usuario de /auth/me', async () => {
    const username = `vendedor.ficticio.${crypto.randomUUID().slice(0, 8)}`;
    stubApi(() => meOf(username));
    await openHome();

    expect(await screen.findByText(username)).toBeTruthy();
  });

  it('lleva a las pantallas del mostrador que el usuario puede usar', async () => {
    stubApi(() => meOf('vendedor.ficticio', ['producto.ver', 'venta.crear']));
    await openHome();

    const nav = await screen.findByRole('navigation', { name: 'Mostrador' });
    expect(
      Array.from(nav.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]),
    ).toEqual([
      ['Buscar repuestos', '/buscar'],
      ['Venta rápida', '/venta'],
      ['Cotización', '/cotizacion'],
    ]);
  });

  it('si /auth/me falla lo dice y deja salir', async () => {
    stubApi(() => json({ error: { code: 'INTERNAL', message: 'x', requestId: 'r' } }, 500));
    await openHome();

    expect(await screen.findByText('No se pudieron cargar los datos de la sesión.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Salir' })).toBeTruthy();
  });

  it('Salir cierra la sesión en la API y vuelve al login', async () => {
    const fetchMock = stubApi(() => meOf('vendedor.ficticio'));
    const router = await openHome();

    fireEvent.click(screen.getByRole('button', { name: 'Salir' }));

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
    expect(getTokenScope()).toBeNull();
    const logout = fetchMock.mock.calls.filter(([url]) => urlOf(url).endsWith('/auth/logout'));
    expect(logout).toHaveLength(1);
    expect(logout[0]![1]?.method).toBe('POST');
  });

  it('si la API no confirma la salida, lo dice y la sesión sigue', async () => {
    stubApi(
      () => meOf('vendedor.ficticio'),
      () => json({ error: { code: 'INTERNAL', message: 'x', requestId: 'r' } }, 500),
    );
    const router = await openHome();

    fireEvent.click(screen.getByRole('button', { name: 'Salir' }));

    expect(
      await screen.findByText('No se pudo cerrar la sesión. Vuelve a intentarlo.'),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/');
    expect(getTokenScope()).toBe('full');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Salir' }).disabled).toBe(false);
  });
});
