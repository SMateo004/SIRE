import { TOKEN_SCOPES } from '@sisrep/shared';
import { z } from 'zod';
import { apiRequest } from '../api/client';
import { ApiError } from '../api/errors';
import { clearAccessToken, setAccessToken } from './access-token';

const tokenResponse = z.object({ accessToken: z.string(), scope: z.enum(TOKEN_SCOPES) });

let inFlight: Promise<boolean> | null = null;

async function renew(): Promise<boolean> {
  try {
    const { accessToken, scope } = await apiRequest('/auth/refresh', {
      method: 'POST',
      schema: tokenResponse,
    });
    setAccessToken(accessToken, scope);
    return true;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    clearAccessToken();
    return false;
  }
}

/**
 * Renueva la sesión con la cookie y dice si lo logró. Las llamadas simultáneas comparten una sola
 * petición: presentar dos veces el mismo refresh revoca la sesión entera (ADR-005).
 */
export function refreshSession(): Promise<boolean> {
  inFlight ??= renew().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
