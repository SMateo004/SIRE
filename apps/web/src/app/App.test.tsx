// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { clearAccessToken, getAccessToken } from '../session/access-token';
import { authedRequest } from '../session/authed-request';
import { installFakeLocks, removeFakeLocks } from '../testing/fake-locks';
import { App } from './App';
import { createAppRouter } from './router';

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  removeFakeLocks();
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

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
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
    // Inicio pide además /auth/me (W-28): solo se cuentan los refresh.
    const refreshes = fetchMock.mock.calls.filter(([url]) => urlOf(url).endsWith('/auth/refresh'));
    expect(refreshes).toHaveLength(1);
  });

  it('sin sesión recuperable va al login', async () => {
    stubFetch(unauthorized);

    const router = renderApp('/');

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
  });

  it('mientras comprueba no muestra ninguna pantalla', async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = stubFetch(() => new Promise<Response>((resolve) => (answer = resolve)));

    renderApp('/');

    expect(screen.getByRole('status').textContent).toBe('Cargando…');
    expect(screen.queryByRole('heading')).toBeNull();

    // Sin responder, el refresh en curso quedaría compartido con el test siguiente. La petición
    // sale después de obtener el lock, así que primero hay que esperarla.
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    answer(unauthorized());
    await screen.findByRole('heading', { name: 'Entrar' });
  });
});

describe('pérdida de la sesión', () => {
  it('si el refresh falla ante un 401, vuelve al login sin navegar a mano', async () => {
    const fetchMock = stubFetch(() => tokenResponse('full'));
    const router = renderApp('/');
    await screen.findByRole('heading', { name: 'Inicio' });

    fetchMock.mockImplementation(() => Promise.resolve(unauthorized()));
    await act(async () => {
      await authedRequest('/recurso', { schema: z.object({}) }).catch(() => undefined);
    });

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
  });

  it('agotar los códigos del 2FA vuelve al login', async () => {
    const fetchMock = stubFetch(() => tokenResponse('mfa_verify'));
    const router = renderApp('/verificar-2fa');
    await screen.findByRole('heading', { name: 'Verificación en dos pasos' });

    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: {
              code: 'MFA_ATTEMPTS_EXCEEDED',
              message: 'Agotados',
              requestId: 'req-ficticio',
            },
          }),
          { status: 401 },
        ),
      ),
    );
    await act(async () => {
      await authedRequest('/auth/mfa/verify', { schema: z.object({}) }).catch(() => undefined);
    });

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
  });
});

describe('sin Web Locks', () => {
  it('al abrir no refresca y pide entrar', async () => {
    removeFakeLocks();
    const fetchMock = stubFetch(() => tokenResponse('full'));

    const router = renderApp('/');

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
