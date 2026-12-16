import { TOKEN_SCOPES } from '@sisrep/shared';
import { z } from 'zod';
import { apiRequest } from '../api/client';
import { ApiError } from '../api/errors';
import { clearAccessToken, getAccessToken, setAccessToken } from './access-token';
import { announceRenewal, canCoordinateRefresh, withRefreshLock } from './tab-sync';

const tokenResponse = z.object({
  accessToken: z.string(),
  scope: z.enum(TOKEN_SCOPES),
  kind: z.enum(['store', 'platform']).default('store'),
});

let inFlight: Promise<boolean> | null = null;

async function renew(staleToken: string | null): Promise<boolean> {
  // Mientras esta pestaña esperaba el lock, otra pudo renovar y anunciar su token.
  const current = getAccessToken();
  if (current !== null && current !== staleToken) return true;

  try {
    const { accessToken, scope, kind } = await apiRequest('/auth/refresh', {
      method: 'POST',
      schema: tokenResponse,
    });
    setAccessToken(accessToken, scope, kind);
    announceRenewal(accessToken, scope, kind);
    return true;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    clearAccessToken();
    return false;
  }
}

/**
 * Renueva la sesión con la cookie y dice si lo logró. Las llamadas simultáneas comparten una sola
 * petición, y entre pestañas va una a la vez: presentar dos veces el mismo refresh revoca la sesión
 * entera (ADR-005). `staleToken` es el token que se rechazó; si ya hay otro, no hace falta renovar.
 */
export function refreshSession(staleToken: string | null = getAccessToken()): Promise<boolean> {
  // Sin Web Locks no se refresca nunca: arriesgar la sesión entera es peor que volver a entrar.
  if (!canCoordinateRefresh()) {
    clearAccessToken();
    return Promise.resolve(false);
  }
  inFlight ??= withRefreshLock(() => renew(staleToken)).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
