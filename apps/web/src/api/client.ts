import type { z } from 'zod';
import { getAccessToken } from '../session/access-token';
import { keyFor, settle } from './idempotency';
import { errorFromResponse, networkError, unexpectedResponse } from './errors';

const API_PREFIX = '/api/v1';

type RequestOptions<T> = {
  /** Para una respuesta 204 se pasa z.undefined(). */
  schema: z.ZodType<T>;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Un archivo como cuerpo crudo (el importador), en lugar de JSON. */
  file?: { data: Blob; contentType: string };
  signal?: AbortSignal;
  /** Un envío que no debe ejecutarse dos veces (cobrar, comprar, enviar…): lleva Idempotency-Key. */
  idempotent?: boolean;
};

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_PREFIX}${path}`, init);
  } catch (error) {
    // Una cancelación no es una falla de red: quien canceló la espera tal cual.
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw networkError();
  }
}

export async function apiRequest<T>(path: string, options: RequestOptions<T>): Promise<T> {
  const { schema, method = 'GET', body, file, signal, idempotent } = options;
  const headers: Record<string, string> = {};
  if (file) headers['content-type'] = file.contentType;
  else if (body !== undefined) headers['content-type'] = 'application/json';
  const token = getAccessToken();
  if (token !== null) headers['authorization'] = `Bearer ${token}`;
  if (idempotent) headers['idempotency-key'] = keyFor(method, path, body);

  const response = await send(path, {
    method,
    headers,
    credentials: 'same-origin',
    ...(file ? { body: file.data } : body !== undefined && { body: JSON.stringify(body) }),
    ...(signal && { signal }),
  });
  // Llegó una respuesta: la clave de este envío ya cumplió (si la red falla, send() lanza antes y se conserva).
  if (idempotent) settle(method, path, body);
  if (!response.ok) throw await errorFromResponse(response);

  const data: unknown =
    response.status === 204 ? undefined : await response.json().catch(() => null);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw unexpectedResponse(response.status);
  return parsed.data;
}
