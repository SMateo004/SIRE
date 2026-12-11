import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiRequest } from './client';
import { ApiError, NETWORK_ERROR, UNEXPECTED_RESPONSE } from './errors';

const schema = z.object({ ok: z.boolean() });

function stubResponse(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function errorResponse(
  status: number,
  error: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify({ error: { requestId: 'req-ficticio', ...error } }), {
    status,
    headers,
  });
}

async function failure(): Promise<ApiError> {
  const error = await apiRequest('/recurso', { schema }).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('errores normalizados', () => {
  it('401 llega con la forma única', async () => {
    stubResponse(errorResponse(401, { code: 'UNAUTHORIZED', message: 'No autenticado' }));

    expect(await failure()).toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'No autenticado',
      requestId: 'req-ficticio',
      issues: [],
      retryAfterSeconds: undefined,
    });
  });

  it('422 trae cada motivo', async () => {
    const issues = [{ path: 'newPassword', message: 'Muy corta' }];
    stubResponse(errorResponse(422, { code: 'VALIDATION_ERROR', message: 'Datos', issues }));

    expect(await failure()).toMatchObject({ status: 422, code: 'VALIDATION_ERROR', issues });
  });

  it('429 trae la espera de Retry-After', async () => {
    stubResponse(
      errorResponse(429, { code: 'LOGIN_THROTTLED', message: 'Espera' }, { 'retry-after': '7' }),
    );

    expect(await failure()).toMatchObject({
      status: 429,
      code: 'LOGIN_THROTTLED',
      retryAfterSeconds: 7,
    });
  });

  it.each([
    ['ausente', {}],
    ['con fecha', { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }],
    ['en cero', { 'retry-after': '0' }],
  ])('Retry-After %s no inventa una espera', async (_name, headers) => {
    stubResponse(errorResponse(429, { code: 'TOO_MANY_REQUESTS', message: 'Espera' }, headers));

    expect((await failure()).retryAfterSeconds).toBeUndefined();
  });

  it('una respuesta que no es de la API no muestra su contenido', async () => {
    stubResponse(new Response('<html>detalle interno del proxy</html>', { status: 502 }));

    const error = await failure();

    expect(error).toMatchObject({ status: 502, code: UNEXPECTED_RESPONSE, issues: [] });
    expect(error.message).not.toContain('proxy');
  });

  it('una falla de red llega con la misma forma y estado 0', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('failed')));

    expect(await failure()).toMatchObject({ status: 0, code: NETWORK_ERROR, issues: [] });
  });

  it('una cancelación no se convierte en falla de red', async () => {
    const abort = new DOMException('cancelada', 'AbortError');
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(abort));

    await expect(apiRequest('/recurso', { schema })).rejects.toBe(abort);
  });
});

describe('apiRequest', () => {
  it('un archivo viaja crudo, con su tipo de contenido y sin JSON', async () => {
    const fetchMock = stubResponse(new Response(JSON.stringify({ ok: true }), { status: 201 }));
    const data = new Blob(['a,b']);
    await apiRequest('/importaciones', {
      method: 'POST',
      file: { data, contentType: 'text/csv' },
      schema,
    });
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.body).toBe(data);
    expect((init.headers as Record<string, string>)['content-type']).toBe('text/csv');
  });

  it('devuelve la respuesta validada', async () => {
    stubResponse(new Response(JSON.stringify({ ok: true, extra: 1 })));

    await expect(apiRequest('/recurso', { schema })).resolves.toEqual({ ok: true });
  });

  it.each([
    ['con otra forma', JSON.stringify({ ok: 'si' })],
    ['que no es JSON', 'hola'],
  ])('rechaza una respuesta correcta %s', async (_name, body) => {
    stubResponse(new Response(body));

    expect(await failure()).toMatchObject({ status: 200, code: UNEXPECTED_RESPONSE });
  });

  it('acepta una respuesta 204 sin cuerpo', async () => {
    stubResponse(new Response(null, { status: 204 }));

    await expect(apiRequest('/recurso', { schema: z.undefined() })).resolves.toBeUndefined();
  });

  it('envía JSON bajo /api/v1 y solo incluye credenciales del mismo origen', async () => {
    const fetchMock = stubResponse(new Response(JSON.stringify({ ok: true })));

    await apiRequest('/auth/login', { schema, method: 'POST', body: { usuario: 'ficticio' } });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/auth/login');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      body: '{"usuario":"ficticio"}',
      headers: { 'content-type': 'application/json' },
    });
  });

  it('sin cuerpo no declara content-type', async () => {
    const fetchMock = stubResponse(new Response(JSON.stringify({ ok: true })));

    await apiRequest('/recurso', { schema });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({});
    expect(init.body).toBeUndefined();
  });
});

describe('idempotencia (doble envío)', () => {
  const body = { total: '10' };
  const keyOf = (fetchMock: ReturnType<typeof stubResponse>, call: number) =>
    (fetchMock.mock.calls[call]![1]!.headers as Record<string, string>)['idempotency-key'];

  it('un envío marcado manda su Idempotency-Key, y una respuesta la descarta', async () => {
    const { resetIdempotency } = await import('./idempotency');
    resetIdempotency();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 201 })),
      );
    vi.stubGlobal('fetch', fetchMock);
    await apiRequest('/ventas', { schema, method: 'POST', body, idempotent: true });
    await apiRequest('/ventas', { schema, method: 'POST', body, idempotent: true });
    expect(keyOf(fetchMock, 0)).toMatch(/^[0-9a-f-]{36}$/);
    expect(keyOf(fetchMock, 1)).not.toBe(keyOf(fetchMock, 0));
  });

  it('dos envíos a la vez con los mismos datos comparten clave; tras un corte de red se reutiliza', async () => {
    const { resetIdempotency } = await import('./idempotency');
    resetIdempotency();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 201 })),
      );
    vi.stubGlobal('fetch', fetchMock);
    await apiRequest('/ventas', { schema, method: 'POST', body, idempotent: true }).catch(
      () => undefined,
    );
    await apiRequest('/ventas', { schema, method: 'POST', body, idempotent: true });
    expect(keyOf(fetchMock, 1)).toBe(keyOf(fetchMock, 0));
    // Otros datos, otra clave; una petición no marcada no lleva clave.
    await apiRequest('/ventas', {
      schema,
      method: 'POST',
      body: { total: '11' },
      idempotent: true,
    });
    expect(keyOf(fetchMock, 2)).not.toBe(keyOf(fetchMock, 0));
    await apiRequest('/ventas', { schema, method: 'POST', body });
    expect(keyOf(fetchMock, 3)).toBeUndefined();
  });
});
