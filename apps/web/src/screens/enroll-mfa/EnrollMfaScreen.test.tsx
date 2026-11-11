// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createAppRouter } from '../../app/router';
import { clearAccessToken } from '../../session/access-token';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

// jsdom no implementa showModal ni close (ver Dialog.test.tsx).
beforeEach(() => {
  installFakeLocks();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Una clave ficticia en base32, distinta en cada corrida. */
function fakeSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => BASE32[byte % 32]).join(
    '',
  );
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function stubApi(enroll: () => Response) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
    const url = urlOf(input);
    if (url.endsWith('/auth/refresh')) {
      return Promise.resolve(
        json({
          accessToken: crypto.randomUUID(),
          tokenType: 'Bearer',
          expiresIn: 600,
          scope: 'mfa_enroll',
        }),
      );
    }
    return Promise.resolve(enroll());
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function openScreen() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/enrolar-2fa'] }));
  render(<App router={router} />);
  await screen.findByRole('heading', { name: 'Activar verificación en dos pasos' });
  return router;
}

function grouped(secret: string) {
  return secret.match(/.{1,4}/g)?.join(' ') ?? '';
}

describe('enrolamiento del 2FA', () => {
  it('no pide el secreto al abrir, solo al pulsar Empezar, y una sola vez', async () => {
    const secret = fakeSecret();
    const fetchMock = stubApi(() =>
      json({ otpauthUri: `otpauth://totp/SIS%20REP:ficticio?secret=${secret}&issuer=SIS%20REP` }),
    );
    await openScreen();
    const enrollCalls = () =>
      fetchMock.mock.calls.filter(([url]) => urlOf(url).endsWith('/auth/mfa/enroll'));
    expect(enrollCalls()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Empezar' }));

    expect(await screen.findByTitle('Código QR para la app autenticadora')).toBeTruthy();
    expect(enrollCalls()).toHaveLength(1);
    // Dibujar el QR no hace más peticiones: solo el refresh al abrir y el enroll.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('la clave solo existe en la página mientras su diálogo está abierto', async () => {
    const secret = fakeSecret();
    stubApi(() => json({ otpauthUri: `otpauth://totp/ficticio?secret=${secret}` }));
    const router = await openScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Empezar' }));
    await screen.findByTitle('Código QR para la app autenticadora');
    expect(document.body.textContent).not.toContain(grouped(secret));

    fireEvent.click(screen.getByRole('button', { name: 'No puedo escanear el código' }));
    expect(screen.getByText(grouped(secret))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(document.body.textContent).not.toContain(grouped(secret));
    expect(router.state.location.href).not.toContain(secret);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('si la API no permite enrolar, muestra su motivo', async () => {
    stubApi(() =>
      json(
        {
          error: {
            code: 'ENROLL_SESSION_REQUIRED',
            message: 'Motivo ficticio de la API',
            requestId: 'req-ficticio',
          },
        },
        403,
      ),
    );
    await openScreen();

    fireEvent.click(screen.getByRole('button', { name: 'Empezar' }));

    expect(await screen.findByText('Motivo ficticio de la API')).toBeTruthy();
    expect(screen.queryByTitle('Código QR para la app autenticadora')).toBeNull();
  });
});
