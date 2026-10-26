import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const REQUEST_ID_HEADER = 'x-request-id';

// Se acepta el X-Request-Id entrante solo si es corto y seguro para logs; si no, se genera uno.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function genRequestId(req: IncomingMessage): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}
