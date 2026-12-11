import type { TokenScope } from '@sisrep/shared';

// Solo en memoria (ADR-005): recargar la página lo pierde, y lo repone el refresh con la cookie.
// El alcance se guarda con el token para que nunca describa a otro token.
export type SessionKind = 'store' | 'platform';
/** La tienda en la que el admin de plataforma está entrando como soporte (ADR-039). */
export type SupportStore = { id: string; name: string };

let session: {
  accessToken: string;
  scope: TokenScope;
  kind: SessionKind;
  support: SupportStore | null;
} | null = null;

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function getAccessToken(): string | null {
  return session?.accessToken ?? null;
}

export function getTokenScope(): TokenScope | null {
  return session?.scope ?? null;
}

export function getSessionKind(): SessionKind {
  return session?.kind ?? 'store';
}

export function getSupportStore(): SupportStore | null {
  return session?.support ?? null;
}

/** Sin `kind`, el token es de la misma identidad que el anterior (otra sucursal, otro alcance). */
export function setAccessToken(
  accessToken: string,
  scope: TokenScope,
  kind: SessionKind = getSessionKind(),
): void {
  const support = kind === 'store' ? getSupportStore() : null;
  session = { accessToken, scope, kind, support };
  notify();
}

export function setSupportToken(accessToken: string, store: SupportStore): void {
  session = { accessToken, scope: 'full', kind: 'store', support: store };
  notify();
}

export function clearAccessToken(): void {
  session = null;
  notify();
}

/** Avisa cada vez que la sesión cambia. Devuelve la función para dejar de escuchar. */
export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
