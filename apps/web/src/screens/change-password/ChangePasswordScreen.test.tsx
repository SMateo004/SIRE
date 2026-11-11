// @vitest-environment jsdom
import { LOGIN_FAILED_MESSAGE } from '@sisrep/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createAppRouter } from '../../app/router';
import { clearAccessToken, getAccessToken } from '../../session/access-token';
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

function apiError(
  status: number,
  code: string,
  extra: { issues?: { path: string; message: string }[]; headers?: Record<string, string> } = {},
) {
  return new Response(
    JSON.stringify({
      error: {
        code,
        message: 'Mensaje de la API',
        requestId: 'req-ficticio',
        issues: extra.issues,
      },
    }),
    { status, headers: extra.headers ?? {} },
  );
}

function tokenResponse(scope: string, accessToken: string = crypto.randomUUID()) {
  return new Response(JSON.stringify({ accessToken, tokenType: 'Bearer', expiresIn: 600, scope }));
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

/** Al abrir hay una sesión con alcance password_change; cada cambio responde con `change`. */
function stubApi(change: () => Response | Promise<Response>) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation((input) =>
      urlOf(input).endsWith('/auth/refresh')
        ? Promise.resolve(tokenResponse('password_change'))
        : Promise.resolve(change()),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function changeCalls(fetchMock: ReturnType<typeof stubApi>) {
  return fetchMock.mock.calls.filter(([url]) => urlOf(url).endsWith('/auth/password'));
}

async function openScreen() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/cambiar-contrasena'] }));
  render(<App router={router} />);
  await screen.findByRole('heading', { name: 'Cambiar contraseña' });
  return router;
}

function fill(current: string, next: string, confirmation = next) {
  fireEvent.change(screen.getByLabelText('Contraseña actual'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('Contraseña nueva'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Repite la contraseña nueva'), {
    target: { value: confirmation },
  });
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar contraseña' }));
}

const newPassword = () => `frase ficticia ${crypto.randomUUID()}`;

describe('cambio de contraseña', () => {
  it.each([
    ['full', 'Inicio', '/'],
    ['mfa_enroll', 'Activar verificación en dos pasos', '/enrolar-2fa'],
  ])('avanza al siguiente alcance: %s', async (scope, title, path) => {
    const accessToken = crypto.randomUUID();
    const fetchMock = stubApi(() => tokenResponse(scope, accessToken));
    const router = await openScreen();
    const current = crypto.randomUUID();
    const next = newPassword();

    fill(current, next);
    submit();

    await screen.findByRole('heading', { name: title });
    expect(router.state.location.pathname).toBe(path);
    expect(getAccessToken()).toBe(accessToken);
    const [, init] = changeCalls(fetchMock)[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      currentPassword: current,
      newPassword: next,
    });
    expect((init.headers as Record<string, string>)['authorization']).toMatch(/^Bearer /);
  });

  it('valida antes de llamar a la API', async () => {
    const fetchMock = stubApi(() => tokenResponse('full'));
    await openScreen();

    fill('', 'corta', 'otra');
    submit();

    expect(await screen.findByText('Escribe tu contraseña actual.')).toBeTruthy();
    expect(screen.getByText('Debe tener al menos 12 caracteres.')).toBeTruthy();
    expect(screen.getByText('No coincide con la contraseña nueva.')).toBeTruthy();
    expect(changeCalls(fetchMock)).toHaveLength(0);
  });

  it('con la contraseña actual incorrecta muestra el mensaje único y vacía los campos', async () => {
    stubApi(() => apiError(401, 'LOGIN_FAILED'));
    await openScreen();

    fill(crypto.randomUUID(), newPassword());
    submit();

    expect(await screen.findByText(LOGIN_FAILED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText('Mensaje de la API')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Contraseña actual').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('Contraseña nueva').value).toBe('');
    expect(getAccessToken()).not.toBeNull();
  });

  it('con 429 muestra la cuenta regresiva y bloquea el envío hasta cero', async () => {
    stubApi(() => apiError(429, 'LOGIN_THROTTLED', { headers: { 'retry-after': '1' } }));
    await openScreen();

    fill(crypto.randomUUID(), newPassword());
    submit();

    expect(await screen.findByRole('timer')).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Cambiar contraseña' });
    expect(button.disabled).toBe(true);
    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 3000 });
  });
});

describe('contraseña nueva rechazada por la política', () => {
  it('muestra cada motivo en el campo de la contraseña nueva', async () => {
    const reasons = [
      'Es una contraseña demasiado común.',
      'No puede contener el nombre de usuario.',
    ];
    stubApi(() =>
      apiError(422, 'VALIDATION_ERROR', {
        issues: reasons.map((message) => ({ path: 'newPassword', message })),
      }),
    );
    await openScreen();

    fill(crypto.randomUUID(), newPassword());
    submit();

    const field = screen.getByLabelText('Contraseña nueva');
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    const description = document.getElementById(field.getAttribute('aria-describedby') ?? '');
    for (const reason of reasons) expect(description?.textContent).toContain(reason);
    expect(screen.queryByText('Mensaje de la API')).toBeNull();
    expect(getAccessToken()).not.toBeNull();
  });

  it('no muestra motivos de otros campos, que llegan en inglés', async () => {
    stubApi(() =>
      apiError(422, 'VALIDATION_ERROR', {
        issues: [{ path: 'currentPassword', message: 'Invalid input: expected string' }],
      }),
    );
    await openScreen();

    fill(crypto.randomUUID(), newPassword());
    submit();

    expect(await screen.findByText('Revisa los datos y vuelve a intentarlo.')).toBeTruthy();
    expect(screen.queryByText(/Invalid input/)).toBeNull();
  });
});
