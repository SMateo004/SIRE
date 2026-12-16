import { apiRequest } from '../api/client';
import { ApiError } from '../api/errors';
import { clearAccessToken, getAccessToken, getSupportStore } from './access-token';
import { refreshSession } from './refresh';

type Options<T> = Parameters<typeof apiRequest<T>>[1];

// Solo este código es un access token rechazado. LOGIN_FAILED o MFA_FAILED también son 401, pero
// un refresh no los arregla.
function isAccessRejected(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 401 && error.code === 'UNAUTHORIZED';
}

// La API ya revocó la sesión parcial: el usuario tiene que volver a entrar.
function endSessionIfMfaExhausted(error: unknown): void {
  if (error instanceof ApiError && error.code === 'MFA_ATTEMPTS_EXCEEDED') clearAccessToken();
}

/** Para rutas con sesión: ante un access token rechazado, un refresh y un solo reintento. */
export async function authedRequest<T>(path: string, options: Options<T>): Promise<T> {
  const sentToken = getAccessToken();
  const inSupport = getSupportStore() !== null;
  try {
    return await apiRequest(path, options);
  } catch (error) {
    endSessionIfMfaExhausted(error);
    if (!isAccessRejected(error)) throw error;
    if (!(await refreshSession(sentToken))) throw error;
    // El soporte venció: la cookie devuelve a la plataforma, y la petición era de la tienda.
    if (inSupport) throw error;
  }

  try {
    return await apiRequest(path, options);
  } catch (error) {
    endSessionIfMfaExhausted(error);
    if (isAccessRejected(error)) clearAccessToken();
    throw error;
  }
}
