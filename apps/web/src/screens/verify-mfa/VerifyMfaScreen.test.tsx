// @vitest-environment jsdom
import { LOGIN_THROTTLED_MESSAGE } from '@sisrep/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

/** Un TOTP ficticio, distinto en cada corrida. */
function fakeTotp(): string {
  return String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0');
}

/** Un código de recuperación ficticio de 16 caracteres, en grupos de 4 con guiones. */
function fakeRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chars = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => alphabet[b % 32]);
  return chars.join('').match(/.{4}/g)!.join('-');
}

/** Al abrir, la sesión es mfa_verify; cada verificación responde con `verify`. */
function stubApi(verify: () => Response) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation((input) =>
      urlOf(input).endsWith('/auth/refresh')
        ? Promise.resolve(tokenResponse('mfa_verify'))
        : Promise.resolve(verify()),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function verifyBodies(fetchMock: ReturnType<typeof stubApi>): unknown[] {
  return fetchMock.mock.calls
    .filter(([url]) => urlOf(url).endsWith('/auth/mfa/verify'))
    .map(([, init]) => JSON.parse(init?.body as string) as unknown);
}

async function openScreen() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/verificar-2fa'] }));
  render(<App router={router} />);
  await screen.findByRole('heading', { name: 'Verificación en dos pasos' });
  return router;
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Verificar' }));
}

describe('verificación del 2FA', () => {
  it('con el TOTP, sin espacios, entra a Inicio con la sesión completa', async () => {
    const fetchMock = stubApi(() => tokenResponse('full'));
    const router = await openScreen();
    const code = fakeTotp();

    type('Código de 6 dígitos', `${code.slice(0, 3)} ${code.slice(3)}`);
    submit();

    await screen.findByRole('heading', { name: 'Inicio' });
    expect(router.state.location.pathname).toBe('/');
    expect(getTokenScope()).toBe('full');
    expect(verifyBodies(fetchMock)).toEqual([{ code }]);
  });

  it('con un código de recuperación entra a Inicio y lo envía como recoveryCode', async () => {
    const fetchMock = stubApi(() => tokenResponse('full'));
    await openScreen();
    const recoveryCode = fakeRecoveryCode();

    fireEvent.click(screen.getByRole('button', { name: 'Usar un código de recuperación' }));
    type('Código de recuperación', ` ${recoveryCode} `);
    submit();

    await screen.findByRole('heading', { name: 'Inicio' });
    expect(verifyBodies(fetchMock)).toEqual([{ recoveryCode }]);
  });

  it('un código incompleto marca el campo y no llama a la API', async () => {
    const fetchMock = stubApi(() => tokenResponse('full'));
    await openScreen();

    type('Código de 6 dígitos', fakeTotp().slice(0, 5));
    submit();
    expect(await screen.findByText('Escribe los 6 dígitos que muestra la app.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Usar un código de recuperación' }));
    type('Código de recuperación', fakeRecoveryCode().slice(0, 10));
    submit();
    expect(
      await screen.findByText('Escribe los 16 caracteres del código de recuperación.'),
    ).toBeTruthy();
    expect(verifyBodies(fetchMock)).toEqual([]);
  });

  it('cambiar de modo borra lo escrito', async () => {
    stubApi(() => tokenResponse('full'));
    await openScreen();

    type('Código de 6 dígitos', fakeTotp());
    fireEvent.click(screen.getByRole('button', { name: 'Usar un código de recuperación' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar el código de la app' }));

    expect(screen.getByLabelText<HTMLInputElement>('Código de 6 dígitos').value).toBe('');
  });

  it('MFA_FAILED muestra el mensaje de la API, borra el código y sigue en la pantalla', async () => {
    const message = `Código incorrecto ficticio ${crypto.randomUUID()}`;
    stubApi(() => apiError(401, 'MFA_FAILED', message));
    const router = await openScreen();

    type('Código de 6 dígitos', fakeTotp());
    submit();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Código de 6 dígitos').value).toBe('');
    expect(router.state.location.pathname).toBe('/verificar-2fa');
    expect(getTokenScope()).toBe('mfa_verify');
  });

  it('MFA_ATTEMPTS_EXCEEDED vuelve al login', async () => {
    stubApi(() => apiError(401, 'MFA_ATTEMPTS_EXCEEDED'));
    const router = await openScreen();

    type('Código de 6 dígitos', fakeTotp());
    submit();

    await screen.findByRole('heading', { name: 'Entrar' });
    expect(router.state.location.pathname).toBe('/entrar');
  });

  it('con 429 y Retry-After muestra la cuenta regresiva y bloquea el envío hasta cero', async () => {
    stubApi(() => {
      const response = apiError(429, 'LOGIN_THROTTLED');
      response.headers.set('retry-after', '1');
      return response;
    });
    await openScreen();

    type('Código de 6 dígitos', fakeTotp());
    submit();

    expect(await screen.findByRole('timer')).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Verificar' });
    expect(button.disabled).toBe(true);
    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 3000 });
  });

  it('con 429 sin Retry-After muestra el mensaje de espera', async () => {
    stubApi(() => apiError(429, 'LOGIN_THROTTLED'));
    await openScreen();

    type('Código de 6 dígitos', fakeTotp());
    submit();

    expect(await screen.findByText(LOGIN_THROTTLED_MESSAGE)).toBeTruthy();
  });
});
