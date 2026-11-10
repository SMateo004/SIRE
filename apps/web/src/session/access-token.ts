import type { TokenScope } from '@sisrep/shared';

// Solo en memoria (ADR-005): recargar la página lo pierde, y lo repone el refresh con la cookie.
// El alcance se guarda con el token para que nunca describa a otro token.
let session: { accessToken: string; scope: TokenScope } | null = null;

export function getAccessToken(): string | null {
  return session?.accessToken ?? null;
}

export function getTokenScope(): TokenScope | null {
  return session?.scope ?? null;
}

export function setAccessToken(accessToken: string, scope: TokenScope): void {
  session = { accessToken, scope };
}

export function clearAccessToken(): void {
  session = null;
}
