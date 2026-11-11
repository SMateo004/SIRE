import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../api/errors';
import { clearAccessToken, getAccessToken, setAccessToken } from './access-token';
import { authedRequest } from './authed-request';
import { installFakeLocks, removeFakeLocks } from '../testing/fake-locks';

const schema = z.object({ ok: z.boolean() });

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

function apiError(status: number, code: string) {
  return new Response(
    JSON.stringify({ error: { code, message: `Mensaje ${code}`, requestId: 'req-ficticio' } }),
    { status },
  );
}

const unauthorized = () => apiError(401, 'UNAUTHORIZED');
const success = () => new Response(JSON.stringify({ ok: true }));
function renewed(accessToken: string) {
  return new Response(
    JSON.stringify({ accessToken, tokenType: 'Bearer', expiresIn: 600, scope: 'full' }),
  );
}

function stubSequence(...responses: (() => Response)[]) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const respond of responses) {
    fetchMock.mockImplementationOnce(() => Promise.resolve(respond()));
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function urls(fetchMock: ReturnType<typeof stubSequence>) {
  return fetchMock.mock.calls.map(([url]) => url);
}

function request() {
  return authedRequest('/recurso', { schema });
}

describe('authedRequest', () => {
  it('sin 401 no refresca', async () => {
    const fetchMock = stubSequence(success);

    await expect(request()).resolves.toEqual({ ok: true });

    expect(urls(fetchMock)).toEqual(['/api/v1/recurso']);
  });

  it('ante 401 refresca una vez y reintenta con el token nuevo', async () => {
    const newToken = crypto.randomUUID();
    setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubSequence(unauthorized, () => renewed(newToken), success);

    await expect(request()).resolves.toEqual({ ok: true });

    expect(urls(fetchMock)).toEqual(['/api/v1/recurso', '/api/v1/auth/refresh', '/api/v1/recurso']);
    const [, retry] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(retry.headers).toMatchObject({ authorization: `Bearer ${newToken}` });
  });

  it('si el refresh falla no reintenta y borra la sesión', async () => {
    setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubSequence(unauthorized, unauthorized);

    await expect(request()).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

    expect(urls(fetchMock)).toEqual(['/api/v1/recurso', '/api/v1/auth/refresh']);
    expect(getAccessToken()).toBeNull();
  });

  it('si el reintento también da 401 no refresca otra vez y borra la sesión', async () => {
    setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubSequence(unauthorized, () => renewed(crypto.randomUUID()), unauthorized);

    await expect(request()).rejects.toBeInstanceOf(ApiError);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getAccessToken()).toBeNull();
  });

  it('si el reintento falla por otro motivo conserva la sesión', async () => {
    const fetchMock = stubSequence(
      unauthorized,
      () => renewed(crypto.randomUUID()),
      () => apiError(422, 'VALIDATION_ERROR'),
    );

    await expect(request()).rejects.toMatchObject({ status: 422 });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getAccessToken()).not.toBeNull();
  });

  it.each([
    [401, 'LOGIN_FAILED'],
    [403, 'FORBIDDEN'],
    [429, 'TOO_MANY_REQUESTS'],
  ])('un %i %s no gasta un refresh', async (status, code) => {
    setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubSequence(() => apiError(status, code));

    await expect(request()).rejects.toMatchObject({ status, code });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).not.toBeNull();
  });
});

describe('token renovado por otra pestaña', () => {
  it('si llegó mientras la petición volvía, reintenta sin refrescar', async () => {
    const newer = crypto.randomUUID();
    setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubSequence(() => {
      setAccessToken(newer, 'full');
      return unauthorized();
    }, success);

    await expect(request()).resolves.toEqual({ ok: true });

    expect(urls(fetchMock)).toEqual(['/api/v1/recurso', '/api/v1/recurso']);
    const [, retry] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(retry.headers).toMatchObject({ authorization: `Bearer ${newer}` });
  });
});

describe('errores del 2FA', () => {
  it('MFA_FAILED llega con su mensaje, sin refresh y sin perder la sesión', async () => {
    setAccessToken(crypto.randomUUID(), 'mfa_verify');
    const fetchMock = stubSequence(() => apiError(401, 'MFA_FAILED'));

    await expect(request()).rejects.toMatchObject({
      code: 'MFA_FAILED',
      message: 'Mensaje MFA_FAILED',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).not.toBeNull();
  });

  it('MFA_ATTEMPTS_EXCEEDED borra la sesión sin refresh y conserva el error', async () => {
    setAccessToken(crypto.randomUUID(), 'mfa_verify');
    const fetchMock = stubSequence(() => apiError(401, 'MFA_ATTEMPTS_EXCEEDED'));

    await expect(request()).rejects.toMatchObject({ code: 'MFA_ATTEMPTS_EXCEEDED' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
  });

  it('MFA_ATTEMPTS_EXCEEDED también borra la sesión si llega en el reintento', async () => {
    setAccessToken(crypto.randomUUID(), 'mfa_verify');
    stubSequence(
      unauthorized,
      () => renewed(crypto.randomUUID()),
      () => apiError(401, 'MFA_ATTEMPTS_EXCEEDED'),
    );

    await expect(request()).rejects.toMatchObject({ code: 'MFA_ATTEMPTS_EXCEEDED' });

    expect(getAccessToken()).toBeNull();
  });
});
