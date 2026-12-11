// @vitest-environment jsdom
import { LOGIN_FAILED_MESSAGE, LOGIN_THROTTLED_MESSAGE } from '@sisrep/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

describe('login rechazado', () => {
  it('con usuario inexistente y con contraseña incorrecta muestra el mismo mensaje', async () => {
    const messages = ['Mensaje ficticio A de la API', 'Mensaje ficticio B de la API'];
    const fetchMock = stubApi(() => apiError(401, 'LOGIN_FAILED', messages.shift()));
    await openLogin();

    const shown: string[] = [];
    for (const [attempt, username] of ['no.existe.ficticio', 'vendedor.ficticio'].entries()) {
      fill(username, crypto.randomUUID());
      submit();
      await waitFor(() => expect(loginCalls(fetchMock)).toHaveLength(attempt + 1));
      await waitFor(() =>
        expect(screen.getByLabelText<HTMLInputElement>('Contraseña').value).toBe(''),
      );
      shown.push(screen.getByText(LOGIN_FAILED_MESSAGE).textContent ?? '');
      expect(screen.queryByText(/Mensaje ficticio/)).toBeNull();
    }

    expect(shown).toEqual([LOGIN_FAILED_MESSAGE, LOGIN_FAILED_MESSAGE]);
  });

  it('con 429 y Retry-After muestra la cuenta regresiva y bloquea el envío hasta cero', async () => {
    stubApi(() => {
      const response = apiError(429, 'LOGIN_THROTTLED');
      response.headers.set('retry-after', '1');
      return response;
    });
    await openLogin();

    fill('vendedor.ficticio', crypto.randomUUID());
    submit();

    expect(await screen.findByRole('timer')).toBeTruthy();
    expect(screen.getByText(/Podrás volver a intentarlo en/)).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Entrar' });
    expect(button.disabled).toBe(true);

    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 3000 });
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('con 429 sin Retry-After muestra el mensaje de espera sin bloquear', async () => {
    stubApi(() => apiError(429, 'LOGIN_THROTTLED', 'Mensaje ficticio de la API'));
    await openLogin();

    fill('vendedor.ficticio', crypto.randomUUID());
    submit();

    expect(await screen.findByText(LOGIN_THROTTLED_MESSAGE)).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Entrar' }).disabled).toBe(false);
  });
});

describe('código de tienda y plataforma', () => {
  const body = (fetchMock: ReturnType<typeof stubApi>) =>
    JSON.parse(loginCalls(fetchMock)[0]![1]!.body as string) as Record<string, string>;

  it('lo envía en minúsculas, lo recuerda y no guarda la contraseña', async () => {
    const password = crypto.randomUUID();
    const fetchMock = stubApi(() => tokenResponse('password_change'));
    await openLogin();
    expect(screen.getByText('Déjalo vacío si administras la plataforma.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Código de tienda (opcional)'), {
      target: { value: ' Mi-Tienda ' },
    });
    fill('vendedor', password);
    submit();
    await screen.findByRole('heading', { name: 'Cambiar contraseña' });
    expect(body(fetchMock)).toEqual({ username: 'vendedor', password, organization: 'mi-tienda' });
    expect(localStorage.getItem('sisrep-store-code')).toBe('mi-tienda');
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(password);

    cleanup();
    clearAccessToken();
    await openLogin();
    expect(screen.getByLabelText<HTMLInputElement>('Código de tienda (opcional)').value).toBe(
      'mi-tienda',
    );
    localStorage.clear();
  });

  it('con código, un rechazo menciona que la tienda puede estar suspendida', async () => {
    stubApi(() => apiError(401, 'LOGIN_FAILED'));
    await openLogin();
    fireEvent.change(screen.getByLabelText('Código de tienda (opcional)'), {
      target: { value: 'cerrada' },
    });
    fill('vendedor', crypto.randomUUID());
    submit();
    expect(await screen.findByText(/puede que la tienda esté suspendida/)).toBeTruthy();
    localStorage.clear();
  });

  it('un admin de plataforma cambia su contraseña en las rutas de plataforma', async () => {
    const fetchMock = stubApi(
      () =>
        new Response(
          JSON.stringify({
            accessToken: crypto.randomUUID(),
            scope: 'password_change',
            kind: 'platform',
          }),
        ),
    );
    await openLogin();
    fill('jefe', crypto.randomUUID());
    submit();
    await screen.findByRole('heading', { name: 'Cambiar contraseña' });
    expect(body(fetchMock)).not.toHaveProperty('organization');
    const next = crypto.randomUUID();
    fireEvent.change(screen.getByLabelText(/actual/i), { target: { value: crypto.randomUUID() } });
    fireEvent.change(screen.getByLabelText(/^(contraseña nueva|nueva contraseña)/i), {
      target: { value: next },
    });
    fireEvent.change(screen.getByLabelText(/repite|confirma/i), { target: { value: next } });
    fireEvent.submit(screen.getByLabelText(/actual/i).closest('form')!);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => urlOf(url).endsWith('/plataforma/auth/password')),
      ).toBe(true),
    );
  });
});
