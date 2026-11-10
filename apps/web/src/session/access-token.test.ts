// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiRequest } from '../api/client';
import {
  clearAccessToken,
  getAccessToken,
  getTokenScope,
  setAccessToken,
} from './access-token';

const sources = import.meta.glob<string>('../{api,session}/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const productionSources = Object.entries(sources).filter(([path]) => !/\.test\.tsx?$/.test(path));

function stubFetch() {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(() => Promise.resolve(new Response('{}')));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentHeaders(fetchMock: ReturnType<typeof stubFetch>) {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return init.headers as Record<string, string>;
}

afterEach(() => {
  clearAccessToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('access token en memoria', () => {
  it('el token y su alcance se guardan y se borran juntos', () => {
    const token = crypto.randomUUID();
    expect(getAccessToken()).toBeNull();
    expect(getTokenScope()).toBeNull();

    setAccessToken(token, 'mfa_enroll');
    expect(getAccessToken()).toBe(token);
    expect(getTokenScope()).toBe('mfa_enroll');

    clearAccessToken();
    expect(getAccessToken()).toBeNull();
    expect(getTokenScope()).toBeNull();
  });

  it('no escribe en almacenamiento persistente ni en cookies, ni al usarlo', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const fetchMock = stubFetch();

    setAccessToken(crypto.randomUUID(), 'full');
    await apiRequest('/recurso', { schema: z.object({}) });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('el código de sesión y de la API no usa ningún almacenamiento persistente', () => {
    expect(productionSources.map(([path]) => path)).toEqual(
      expect.arrayContaining(['../api/client.ts', './access-token.ts']),
    );

    for (const [, source] of productionSources) {
      expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\./);
    }
  });
});

describe('envío del access token', () => {
  it('viaja como Bearer, y nunca en la URL', async () => {
    const token = crypto.randomUUID();
    const fetchMock = stubFetch();
    setAccessToken(token, 'full');

    await apiRequest('/recurso', { schema: z.object({}) });

    expect(sentHeaders(fetchMock).authorization).toBe(`Bearer ${token}`);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/recurso');
  });

  it('sin token no manda la cabecera', async () => {
    const fetchMock = stubFetch();

    await apiRequest('/recurso', { schema: z.object({}) });

    expect(sentHeaders(fetchMock)).not.toHaveProperty('authorization');
  });

  it('al borrarlo deja de enviarse', async () => {
    const fetchMock = stubFetch();
    setAccessToken(crypto.randomUUID(), 'full');
    clearAccessToken();

    await apiRequest('/recurso', { schema: z.object({}) });

    expect(sentHeaders(fetchMock)).not.toHaveProperty('authorization');
  });
});
