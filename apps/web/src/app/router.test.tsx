// @vitest-environment jsdom
import type { TokenScope } from '@sisrep/shared';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { clearAccessToken, setAccessToken } from '../session/access-token';
import { isAllowedPath, LOGIN_PATH, screenForScope } from '../session/scope-screen';
import { type AppPath, COUNTER_PATHS, createAppRouter, SCREEN_TITLES } from './router';

afterEach(() => {
  cleanup();
  clearAccessToken();
});

const SCOPES: (TokenScope | null)[] = ['full', 'password_change', 'mfa_enroll', 'mfa_verify', null];
const PATHS = [...(Object.keys(SCREEN_TITLES) as AppPath[]), '/ruta/que/no-existe'];

const cases = SCOPES.flatMap((scope) => PATHS.map((path) => [scope, path] as const));

function signIn(scope: TokenScope | null) {
  if (scope !== null) setAccessToken(crypto.randomUUID(), scope);
}

async function open(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(history);
  render(<RouterProvider router={router} />);
  await screen.findByRole('heading', { level: 1 });
  return { history, router };
}

function expectOnlyScreen(path: AppPath) {
  expect(screen.getAllByRole('heading', { level: 1 }).map((title) => title.textContent)).toEqual([
    SCREEN_TITLES[path],
  ]);
}

describe('guardias de ruta', () => {
  it.each(cases)('con alcance %s, al abrir %s solo ve su pantalla', async (scope, path) => {
    signIn(scope);

    const { router } = await open(path);

    // Con la sesión completa también se puede estar en las pantallas del mostrador.
    const allowed = isAllowedPath(scope, path, COUNTER_PATHS)
      ? (path as AppPath)
      : screenForScope(scope);
    expect(router.state.location.pathname).toBe(allowed);
    expectOnlyScreen(allowed);
  });

  it('Atrás tampoco muestra la pantalla prohibida', async () => {
    signIn('mfa_enroll');
    const { history, router } = await open('/enrolar-2fa');
    await router.navigate({ to: '/' });
    await waitFor(() => expect(router.state.status).toBe('idle'));

    history.back();

    await waitFor(() => expect(router.state.status).toBe('idle'));
    expect(router.state.location.pathname).toBe('/enrolar-2fa');
    expectOnlyScreen('/enrolar-2fa');
  });

  it('navegar dentro de la aplicación a otra pantalla tampoco la muestra', async () => {
    signIn('mfa_enroll');
    const { router } = await open('/enrolar-2fa');

    await router.navigate({ to: '/' });

    await waitFor(() => expect(router.state.status).toBe('idle'));
    expect(router.state.location.pathname).toBe('/enrolar-2fa');
    expectOnlyScreen('/enrolar-2fa');
  });

  it('al perder la sesión, la siguiente navegación lleva al login', async () => {
    signIn('full');
    const { router } = await open('/');

    clearAccessToken();
    await router.navigate({ to: '/cambiar-contrasena' });

    await waitFor(() => expect(router.state.location.pathname).toBe(LOGIN_PATH));
    await waitFor(() => expectOnlyScreen(LOGIN_PATH));
  });
});
