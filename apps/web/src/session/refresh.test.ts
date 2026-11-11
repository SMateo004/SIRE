import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, getTokenScope, setAccessToken } from './access-token';
import { refreshSession } from './refresh';
import { installFakeLocks, removeFakeLocks } from '../testing/fake-locks';

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

function tokenBody(accessToken: string) {
  return JSON.stringify({ accessToken, tokenType: 'Bearer', expiresIn: 600, scope: 'full' });
}

function stubFetch(respond: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(respond()));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function unauthorized() {
  return new Response(
    JSON.stringify({
      error: { code: 'UNAUTHORIZED', message: 'No autenticado', requestId: 'req-ficticio' },
    }),
    { status: 401 },
  );
}

describe('refreshSession', () => {
  it('guarda el token y el alcance nuevos', async () => {
    const token = crypto.randomUUID();
    const fetchMock = stubFetch(() => new Response(tokenBody(token)));

    await expect(refreshSession()).resolves.toBe(true);

    expect(getAccessToken()).toBe(token);
    expect(getTokenScope()).toBe('full');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/auth/refresh');
    expect(init.method).toBe('POST');
  });

  it('las llamadas simultáneas hacen una sola petición', async () => {
    let release: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = stubFetch(() => pending);

    const calls = [refreshSession(), refreshSession(), refreshSession()];
    release(new Response(tokenBody(crypto.randomUUID())));

    await expect(Promise.all(calls)).resolves.toEqual([true, true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('terminada una, la siguiente vuelve a pedir', async () => {
    const fetchMock = stubFetch(() => new Response(tokenBody(crypto.randomUUID())));

    await refreshSession();
    await refreshSession();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rechazado, borra la sesión y lo informa', async () => {
    setAccessToken(crypto.randomUUID(), 'full');
    stubFetch(unauthorized);

    await expect(refreshSession()).resolves.toBe(false);

    expect(getAccessToken()).toBeNull();
    expect(getTokenScope()).toBeNull();
  });

  it('sin conexión, borra la sesión y lo informa', async () => {
    setAccessToken(crypto.randomUUID(), 'full');
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('failed')));

    await expect(refreshSession()).resolves.toBe(false);

    expect(getAccessToken()).toBeNull();
  });

  it('tras un fallo se puede volver a intentar', async () => {
    stubFetch(unauthorized);
    await refreshSession();
    const fetchMock = stubFetch(() => new Response(tokenBody(crypto.randomUUID())));

    await expect(refreshSession()).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('sin Web Locks', () => {
  it('no refresca y borra la sesión', async () => {
    removeFakeLocks();
    setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubFetch(() => new Response(tokenBody(crypto.randomUUID())));

    await expect(refreshSession()).resolves.toBe(false);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
  });
});
