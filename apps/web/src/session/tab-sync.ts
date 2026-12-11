import { TOKEN_SCOPES, type TokenScope } from '@sisrep/shared';
import { z } from 'zod';
import {
  clearAccessToken,
  getSessionKind,
  getSupportStore,
  type SessionKind,
  setAccessToken,
} from './access-token';

const CHANNEL_NAME = 'sisrep-session';
const REFRESH_LOCK = 'sisrep-refresh';

// Cada aviso lleva el id de la pestaña que lo envía: un BroadcastChannel entrega el mensaje a toda
// otra instancia del mismo nombre, también a las de la misma pestaña (W-38).
const TAB_ID = crypto.randomUUID();

const message = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('renewed'),
    from: z.string(),
    accessToken: z.string(),
    scope: z.enum(TOKEN_SCOPES),
    kind: z.enum(['store', 'platform']).default('store'),
  }),
  z.object({ type: z.literal('signed-out'), from: z.string() }),
]);
type Notice =
  | { type: 'renewed'; accessToken: string; scope: TokenScope; kind: SessionKind }
  | { type: 'signed-out' };

// Un solo canal por pestaña, para avisar y para escuchar: una instancia no recibe lo que envía.
let channel: BroadcastChannel | null = null;
function sessionChannel(): BroadcastChannel {
  return (channel ??= new BroadcastChannel(CHANNEL_NAME));
}

/** Sin Web Locks no hay forma de evitar que dos pestañas presenten el mismo refresh. */
export function canCoordinateRefresh(): boolean {
  return typeof (navigator as { locks?: LockManager }).locks?.request === 'function';
}

/** Corre `work` con exclusión entre pestañas: presentar dos veces un refresh revoca la sesión. */
export function withRefreshLock<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks.request(REFRESH_LOCK, work);
}

function broadcast(notice: Notice): void {
  sessionChannel().postMessage({ ...notice, from: TAB_ID });
}

export function announceRenewal(
  accessToken: string,
  scope: TokenScope,
  kind: SessionKind = getSessionKind(),
): void {
  // El token de soporte es solo de esta pestaña.
  if (getSupportStore() !== null) return;
  broadcast({ type: 'renewed', accessToken, scope, kind });
}

export function announceSignOut(): void {
  broadcast({ type: 'signed-out' });
}

/**
 * Adopta el token que renovó otra pestaña y sale cuando otra sale, sin llamar a la API: la sesión
 * ya está cerrada. Devuelve la función para dejar de escuchar.
 */
export function listenToOtherTabs(): () => void {
  const listening = sessionChannel();
  listening.onmessage = (event: MessageEvent<unknown>) => {
    const parsed = message.safeParse(event.data);
    if (!parsed.success || parsed.data.from === TAB_ID) return;
    if (parsed.data.type === 'signed-out') clearAccessToken();
    // En soporte, la pestaña no cambia de identidad porque otra renueve la de plataforma.
    else if (getSupportStore() === null) {
      setAccessToken(parsed.data.accessToken, parsed.data.scope, parsed.data.kind);
    }
  };
  return () => {
    listening.close();
    if (channel === listening) channel = null;
  };
}
