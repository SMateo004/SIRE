// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken } from '../session/access-token';
import { App } from './App';
import { createAppRouter } from './router';

afterEach(() => {
  cleanup();
  clearAccessToken();
  vi.unstubAllGlobals();
});

function tokenResponse(scope: string) {
  return new Response(
    JSON.stringify({
      accessToken: crypto.randomUUID(),
      tokenType: 'Bearer',
      expiresIn: 600,
      scope,
    }),
  );
}

function unauthorized() {
  return new Response(
    JSON.stringify({
      error: { code: 'UNAUTHORIZED', message: 'No autenticado', requestId: 'req-ficticio' },
    }),
    { status: 401 },
  );
}

function stubFetch(respond: () => Promise<Response> | Response) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(respond()));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderApp(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(
    <StrictMode>
      <App router={router} />
    </StrictMode>,
  );
  return router;
}

describe('recuperación de la sesión al abrir', () => {
  it('recupera la sesión y conserva la pantalla de la URL', async () => {
    stubFetch(() => tokenResponse('password_change'));

    const router = renderApp('/cambiar-contrasena');

    await screen.findByRole('heading', { name: 'Cambiar contraseña' });
    expect(router.state.location.pathname).toBe('/cambiar-contrasena');
    expect(getAccessToken()).not.toBeNull();
  });

  it('hace un solo refresh, también con el doble efecto de StrictMode', async () => {
    const fetchMock = stubFetch(() => tokenResponse('full'));

    renderApp('/');

    await screen.findByRole('heading', { name: 'Inicio' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sin sesión recuperable va al login', async () => {
    stubFetch(unauthorized);

    const router = renderApp('/');

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
  });

  it('mientras comprueba no muestra ninguna pantalla', () => {
    stubFetch(() => new Promise<Response>(() => undefined));

    renderApp('/');

    expect(screen.getByRole('status').textContent).toBe('Cargando…');
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
