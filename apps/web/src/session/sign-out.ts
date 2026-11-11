import { z } from 'zod';
import { ApiError } from '../api/errors';
import { clearAccessToken } from './access-token';
import { authedRequest } from './authed-request';
import { announceSignOut } from './tab-sync';

/**
 * Cierra la sesión en la API y en todas las pestañas. Si la API no confirma, no borra nada y
 * devuelve el error: con la cookie viva, quien recargue en una PC compartida entraría igual.
 */
export async function signOut(): Promise<void> {
  try {
    await authedRequest('/auth/logout', { method: 'POST', schema: z.undefined() });
  } catch (error) {
    // 401: la sesión ya no existía, que es lo que se buscaba.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
  clearAccessToken();
  announceSignOut();
}
