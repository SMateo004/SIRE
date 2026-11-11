import { TOKEN_SCOPES, type TokenScope } from '@sisrep/shared';
import { z } from 'zod';
import { setAccessToken } from './access-token';

const CHANNEL_NAME = 'sisrep-session';
const REFRESH_LOCK = 'sisrep-refresh';

const renewal = z.object({
  type: z.literal('renewed'),
  accessToken: z.string(),
  scope: z.enum(TOKEN_SCOPES),
});

/** Corre `work` con exclusión entre pestañas: presentar dos veces un refresh revoca la sesión. */
export function withRefreshLock<T>(work: () => Promise<T>): Promise<T> {
  // Sin Web Locks solo queda la protección dentro de la pestaña; W-20 define ese caso.
  if (!('locks' in navigator)) return work();
  return navigator.locks.request(REFRESH_LOCK, work);
}

export function announceRenewal(accessToken: string, scope: TokenScope): void {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage({ type: 'renewed', accessToken, scope });
  channel.close();
}

/** Adopta el token que renovó otra pestaña. Devuelve la función para dejar de escuchar. */
export function listenForRenewals(): () => void {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = renewal.safeParse(event.data);
    if (message.success) setAccessToken(message.data.accessToken, message.data.scope);
  };
  return () => channel.close();
}
