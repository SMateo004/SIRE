// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createAppRouter } from '../../app/router';
import { clearAccessToken } from '../../session/access-token';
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

function apiError(status: number, code: string, message = 'Mensaje de la API') {
  return new Response(JSON.stringify({ error: { code, message, requestId: 'req-ficticio' } }), {
    status,
  });
}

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

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

/** Al abrir no hay sesión (refresh 401); cada login responde con `login`. */
function stubApi(login: () => Response | Promise<Response>) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation((input) =>
      urlOf(input).endsWith('/auth/refresh')
        ? Promise.resolve(apiError(401, 'UNAUTHORIZED'))
        : Promise.resolve(login()),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function loginCalls(fetchMock: ReturnType<typeof stubApi>) {
  return fetchMock.mock.calls.filter(([url]) => urlOf(url).endsWith('/auth/login'));
}

async function openLogin() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/entrar'] }));
  render(<App router={router} />);
  await screen.findByRole('heading', { name: 'Entrar' });
  return router;
}

function fill(username: string, password: string) {
  fireEvent.change(screen.getByLabelText('Usuario'), { target: { value: username } });
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: password } });
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
}

describe('login', () => {
  it.each([
    ['full', 'Inicio', '/'],
    ['password_change', 'Cambiar contraseña', '/cambiar-contrasena'],
    ['mfa_enroll', 'Activar verificación en dos pasos', '/enrolar-2fa'],
    ['mfa_verify', 'Verificación en dos pasos', '/verificar-2fa'],
  ])('con alcance %s entra a %s', async (scope, title, path) => {
    const fetchMock = stubApi(() => tokenResponse(scope));
    const router = await openLogin();

    fill('  vendedor.ficticio  ', crypto.randomUUID());
    submit();

    await screen.findByRole('heading', { name: title });
    expect(router.state.location.pathname).toBe(path);
    const [, init] = loginCalls(fetchMock)[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ username: 'vendedor.ficticio' });
  });

  it('sin datos marca cada campo y no llama a la API', async () => {
    const fetchMock = stubApi(() => tokenResponse('full'));
    await openLogin();

    submit();

    expect(await screen.findByText('Escribe tu usuario.')).toBeTruthy();
    expect(screen.getByText('Escribe tu contraseña.')).toBeTruthy();
    expect(screen.getByLabelText('Usuario').getAttribute('aria-invalid')).toBe('true');
    expect(loginCalls(fetchMock)).toHaveLength(0);
  });

  it('sin conexión lo dice, borra la contraseña y conserva el usuario', async () => {
    stubApi(() => Promise.reject(new TypeError('failed')));
    await openLogin();

    fill('vendedor.ficticio', crypto.randomUUID());
    submit();

    expect(await screen.findByText('No se pudo conectar con el servidor')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Contraseña').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('Usuario').value).toBe('vendedor.ficticio');
  });

  it('sin Web Locks explica por qué se pide entrar', async () => {
    removeFakeLocks();
    stubApi(() => tokenResponse('full'));

    await openLogin();

    expect(screen.getByText(/no permite mantener la sesión/)).toBeTruthy();
  });

  it('con Web Locks no muestra esa explicación', async () => {
    stubApi(() => tokenResponse('full'));

    await openLogin();

    expect(screen.queryByText(/no permite mantener la sesión/)).toBeNull();
  });
});
