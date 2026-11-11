import { TOKEN_SCOPES, type TokenScope } from '@sisrep/shared';
import { z } from 'zod';
import { clearAccessToken, setAccessToken } from './access-token';

const CHANNEL_NAME = 'sisrep-session';
const REFRESH_LOCK = 'sisrep-refresh';

const message = z.discriminatedUnion('type', [
  z.object({ type: z.literal('renewed'), accessToken: z.string(), scope: z.enum(TOKEN_SCOPES) }),
  z.object({ type: z.literal('signed-out') }),
]);

/** Sin Web Locks no hay forma de evitar que dos pestañas presenten el mismo refresh. */
export function canCoordinateRefresh(): boolean {
  return typeof (navigator as { locks?: LockManager }).locks?.request === 'function';
}

/** Corre `work` con exclusión entre pestañas: presentar dos veces un refresh revoca la sesión. */
export function withRefreshLock<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks.request(REFRESH_LOCK, work);
}

function broadcast(data: z.infer<typeof message>): void {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage(data);
  channel.close();
}

export function announceRenewal(accessToken: string, scope: TokenScope): void {
  broadcast({ type: 'renewed', accessToken, scope });
}

export function announceSignOut(): void {
  broadcast({ type: 'signed-out' });
}

/**
 * Adopta el token que renovó otra pestaña y sale cuando otra sale, sin llamar a la API: la sesión
 * ya está cerrada. Devuelve la función para dejar de escuchar.
 */
export function listenToOtherTabs(): () => void {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const parsed = message.safeParse(event.data);
    if (!parsed.success) return;
    if (parsed.data.type === 'renewed') setAccessToken(parsed.data.accessToken, parsed.data.scope);
    else clearAccessToken();
  };
  return () => channel.close();
}
