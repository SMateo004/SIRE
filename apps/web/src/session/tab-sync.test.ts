import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLocks } from '../testing/fake-locks';

// Dos pestañas: cada import tras resetModules es una memoria de sesión aparte, y lo único que
// comparten es lo que comparte un navegador: la cola del lock y el canal.
// Como en el navegador, un mensaje llega a toda otra instancia con el mismo nombre, también a las de
// la misma pestaña.
class FakeBroadcastChannel {
  static open = new Set<FakeBroadcastChannel>();
  static created = 0;
  // En el navegador la entrega es asíncrona: con `deferred`, los mensajes esperan a `flush()`.
  static deferred = false;
  static pending: (() => void)[] = [];
  static flush() {
    for (const deliver of FakeBroadcastChannel.pending.splice(0)) deliver();
  }
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  constructor(readonly name: string) {
    FakeBroadcastChannel.open.add(this);
    FakeBroadcastChannel.created++;
  }
  postMessage(data: unknown) {
    for (const other of FakeBroadcastChannel.open) {
      if (other !== this && other.name === this.name) {
        const deliver = () => other.onmessage?.({ data } as MessageEvent<unknown>);
        if (FakeBroadcastChannel.deferred) FakeBroadcastChannel.pending.push(deliver);
        else deliver();
      }
    }
  }
  close() {
    FakeBroadcastChannel.open.delete(this);
  }
}

let locks: ReturnType<typeof fakeLocks>;

beforeEach(() => {
  locks = fakeLocks();
  FakeBroadcastChannel.open.clear();
  FakeBroadcastChannel.created = 0;
  FakeBroadcastChannel.deferred = false;
  FakeBroadcastChannel.pending = [];
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  vi.stubGlobal('navigator', { locks });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function openTab() {
  vi.resetModules();
  const [session, refresh, sync, signOut] = await Promise.all([
    import('./access-token'),
    import('./refresh'),
    import('./tab-sync'),
    import('./sign-out'),
  ]);
  sync.listenToOtherTabs();
  return { ...session, ...refresh, ...sync, ...signOut };
}

function renewedResponse() {
  return new Response(
    JSON.stringify({
      accessToken: crypto.randomUUID(),
      tokenType: 'Bearer',
      expiresIn: 600,
      scope: 'full',
    }),
  );
}

function unauthorized() {
  return new Response(
    JSON.stringify({
      error: { code: 'UNAUTHORIZED', message: 'No autenticado', requestId: 'req-ficticio' },
    }),
    { status: 401 },
  );
}

function stubFetch(respond: () => Response) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(respond()));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('refresh entre pestañas', () => {
  it('dos pestañas con el token vencido hacen un solo refresh y comparten el token', async () => {
    const first = await openTab();
    const second = await openTab();
    first.setAccessToken(crypto.randomUUID(), 'full');
    second.setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubFetch(renewedResponse);

    await expect(Promise.all([first.refreshSession(), second.refreshSession()])).resolves.toEqual([
      true,
      true,
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.getAccessToken()).toBe(second.getAccessToken());
  });

  it('el refresh corre dentro del lock compartido', async () => {
    const tab = await openTab();
    const fetchMock = stubFetch(renewedResponse);

    await tab.refreshSession();

    expect(locks.request).toHaveBeenCalledTimes(1);
    expect(locks.request.mock.calls[0]?.[0]).toBe('sisrep-refresh');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('con el lock tomado por otra pestaña, espera antes de pedir', async () => {
    let releaseLock: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    void locks.request('sisrep-refresh', () => held);
    const tab = await openTab();
    const fetchMock = stubFetch(renewedResponse);

    const refresh = tab.refreshSession();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();

    releaseLock();
    await refresh;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('si el token rechazado ya fue reemplazado, no pide otro', async () => {
    const tab = await openTab();
    const rejected = crypto.randomUUID();
    tab.setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubFetch(renewedResponse);

    await expect(tab.refreshSession(rejected)).resolves.toBe(true);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('si la primera falla, la segunda intenta la suya y ninguna adopta un token', async () => {
    const first = await openTab();
    const second = await openTab();
    first.setAccessToken(crypto.randomUUID(), 'full');
    second.setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubFetch(unauthorized);

    await expect(Promise.all([first.refreshSession(), second.refreshSession()])).resolves.toEqual([
      false,
      false,
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(first.getAccessToken()).toBeNull();
    expect(second.getAccessToken()).toBeNull();
  });

  it('ignora un mensaje del canal con otra forma', async () => {
    const tab = await openTab();
    const other = new FakeBroadcastChannel('sisrep-session');

    other.postMessage({ type: 'renewed', accessToken: 123 });

    expect(tab.getAccessToken()).toBeNull();
  });

  it('dejar de escuchar cierra el canal', async () => {
    const tab = await openTab();

    // La pestaña ya escucha: volver a escuchar usa el mismo canal.
    const stop = tab.listenToOtherTabs();
    expect(FakeBroadcastChannel.open.size).toBe(1);

    stop();
    expect(FakeBroadcastChannel.open.size).toBe(0);
  });
});

describe('eco del propio aviso (W-38)', () => {
  it('la pestaña que avisa no adopta su propio aviso de renovación', async () => {
    const tab = await openTab();
    const current = crypto.randomUUID();
    tab.setAccessToken(current, 'full');

    tab.announceRenewal(crypto.randomUUID(), 'full');

    expect(tab.getAccessToken()).toBe(current);
  });

  it('la pestaña que avisa la salida no se cierra por su propio aviso', async () => {
    const tab = await openTab();
    tab.setAccessToken(crypto.randomUUID(), 'full');

    tab.announceSignOut();

    expect(tab.getAccessToken()).not.toBeNull();
  });

  it('el eco de un token viejo no pisa uno más nuevo de la misma pestaña', async () => {
    FakeBroadcastChannel.deferred = true;
    const tab = await openTab();
    const older = crypto.randomUUID();
    tab.setAccessToken(older, 'full');
    tab.announceRenewal(older, 'full');
    const newer = crypto.randomUUID();
    tab.setAccessToken(newer, 'full');

    FakeBroadcastChannel.flush();

    expect(tab.getAccessToken()).toBe(newer);
  });

  it('el aviso de otra pestaña sí se adopta', async () => {
    const first = await openTab();
    const second = await openTab();
    const renewed = crypto.randomUUID();

    second.announceRenewal(renewed, 'full');

    expect(first.getAccessToken()).toBe(renewed);
    expect(first.getTokenScope()).toBe('full');
  });

  it('reconoce su propio aviso aunque llegue por otra instancia del canal', async () => {
    const tab = await openTab();
    const spy = new FakeBroadcastChannel('sisrep-session');
    const seen: unknown[] = [];
    spy.onmessage = (event) => seen.push(event.data);
    const current = crypto.randomUUID();
    tab.setAccessToken(current, 'full');
    tab.announceRenewal(crypto.randomUUID(), 'full');
    expect(seen).toHaveLength(1);
    spy.close();

    new FakeBroadcastChannel('sisrep-session').postMessage(seen[0]);

    expect(tab.getAccessToken()).toBe(current);
  });

  it('avisar reutiliza el canal de la pestaña en vez de abrir uno por aviso', async () => {
    const tab = await openTab();
    const before = FakeBroadcastChannel.created;

    tab.announceRenewal(crypto.randomUUID(), 'full');
    tab.announceSignOut();

    expect(FakeBroadcastChannel.created).toBe(before);
  });
});

describe('salir entre pestañas', () => {
  async function twoSignedInTabs() {
    const first = await openTab();
    const second = await openTab();
    first.setAccessToken(crypto.randomUUID(), 'full');
    second.setAccessToken(crypto.randomUUID(), 'full');
    return { first, second };
  }

  it('salir en una cierra la otra, con una sola llamada a la API', async () => {
    const { first, second } = await twoSignedInTabs();
    const fetchMock = stubFetch(() => new Response(null, { status: 204 }));

    await first.signOut();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/v1/auth/logout']);
    expect(first.getAccessToken()).toBeNull();
    expect(second.getAccessToken()).toBeNull();
  });

  it('si la sesión ya no existía, también sale en las dos', async () => {
    const { first, second } = await twoSignedInTabs();
    stubFetch(unauthorized);

    await expect(first.signOut()).resolves.toBeUndefined();

    expect(first.getAccessToken()).toBeNull();
    expect(second.getAccessToken()).toBeNull();
  });

  it('si la API no confirma, no sale en ninguna y devuelve el error', async () => {
    const { first, second } = await twoSignedInTabs();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('failed')));

    await expect(first.signOut()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

    expect(first.getAccessToken()).not.toBeNull();
    expect(second.getAccessToken()).not.toBeNull();
  });
});

describe('sin Web Locks', () => {
  it('dos pestañas con el token vencido no refrescan y vuelven a pedir entrar', async () => {
    vi.stubGlobal('navigator', {});
    const first = await openTab();
    const second = await openTab();
    first.setAccessToken(crypto.randomUUID(), 'full');
    second.setAccessToken(crypto.randomUUID(), 'full');
    const fetchMock = stubFetch(renewedResponse);

    await expect(Promise.all([first.refreshSession(), second.refreshSession()])).resolves.toEqual([
      false,
      false,
    ]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(first.getAccessToken()).toBeNull();
    expect(second.getAccessToken()).toBeNull();
  });
});
