import { z } from 'zod';
import { ApiError } from '../api/errors';
import { clearAccessToken, getSupportStore } from './access-token';
import { authedRequest } from './authed-request';
import { authPath } from './auth-path';
import { refreshSession } from './refresh';
import { announceSignOut } from './tab-sync';

async function closeSession(path: string): Promise<void> {
  try {
    await authedRequest(path, { method: 'POST', schema: z.undefined() });
  } catch (error) {
    // 401: la sesión ya no existía, que es lo que se buscaba.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
}

/** Cierra la sesión de soporte y vuelve a la de plataforma con la cookie, que sigue viva. */
export async function leaveSupport(): Promise<void> {
  if (getSupportStore() === null) return;
  await closeSession('/auth/logout');
  await refreshSession();
}

/**
 * Cierra la sesión en la API y en todas las pestañas. Si la API no confirma, no borra nada y
 * devuelve el error: con la cookie viva, quien recargue en una PC compartida entraría igual.
 */
export async function signOut(): Promise<void> {
  await closeSession(authPath('/logout'));
  clearAccessToken();
  announceSignOut();
}
