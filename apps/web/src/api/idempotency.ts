// Doble envío (OLEADA 5): el mismo envío repetido (doble clic, reintento tras un corte de red) lleva la
// misma Idempotency-Key, y la API ejecuta la operación una sola vez y devuelve la misma respuesta.
// - Mientras la petición sigue en curso, el mismo envío reutiliza su clave.
// - Si la red falló sin respuesta (no se sabe si la API la ejecutó), la clave se guarda 2 minutos: el
//   reintento con los mismos datos usa la misma y no duplica.
// - Con cualquier respuesta de la API (bien o mal) la clave se descarta: el próximo envío es otro.
const KEEP_AFTER_NETWORK_FAILURE_MS = 2 * 60_000;

interface Entry {
  key: string;
  expiresAt: number;
}
const entries = new Map<string, Entry>();

const signature = (method: string, path: string, body: unknown) =>
  `${method} ${path} ${JSON.stringify(body ?? null)}`;

/** La clave de este envío: la que ya tiene si sigue vigente, o una nueva. */
export function keyFor(method: string, path: string, body: unknown, now = Date.now()): string {
  const sig = signature(method, path, body);
  const found = entries.get(sig);
  if (found && found.expiresAt > now) return found.key;
  const entry = { key: crypto.randomUUID(), expiresAt: now + KEEP_AFTER_NETWORK_FAILURE_MS };
  entries.set(sig, entry);
  return entry.key;
}

/** La API respondió (bien o mal): el envío terminó y su clave ya no sirve. */
export function settle(method: string, path: string, body: unknown): void {
  entries.delete(signature(method, path, body));
}

/** Solo para pruebas. */
export function resetIdempotency(): void {
  entries.clear();
}
