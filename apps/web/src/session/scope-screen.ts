import type { TokenScope } from '@sisrep/shared';
import type { SessionKind } from './access-token';

export const LOGIN_PATH = '/entrar';

const PATH_BY_SCOPE = {
  full: '/',
  password_change: '/cambiar-contrasena',
  mfa_enroll: '/enrolar-2fa',
  mfa_verify: '/verificar-2fa',
} as const satisfies Record<TokenScope, string>;

export const PLATFORM_HOME = '/plataforma';

export type ScreenPath = (typeof PATH_BY_SCOPE)[TokenScope] | typeof LOGIN_PATH;

/** La única pantalla a la que puede entrar cada alcance; sin sesión (null), el login. */
export function screenForScope(scope: TokenScope | null): ScreenPath {
  return scope === null ? LOGIN_PATH : PATH_BY_SCOPE[scope];
}

/** Como screenForScope, pero la sesión completa de plataforma tiene su propia zona. */
export function homeFor(
  scope: TokenScope | null,
  kind: SessionKind,
): ScreenPath | typeof PLATFORM_HOME {
  return scope === 'full' && kind === 'platform' ? PLATFORM_HOME : screenForScope(scope);
}

/**
 * Si el alcance puede estar en esa ruta. Con la sesión completa, Inicio y las pantallas del
 * mostrador (`counterPaths`); cualquier otro alcance, solo su pantalla.
 */
export function isAllowedPath(
  scope: TokenScope | null,
  path: string,
  counterPaths: readonly string[],
  kind: SessionKind = 'store',
): boolean {
  // La zona de plataforma y la de tienda no se cruzan nunca.
  if (scope === 'full' && kind === 'platform') {
    return path === PLATFORM_HOME || path.startsWith(`${PLATFORM_HOME}/`);
  }
  if (scope === 'full' && counterPaths.includes(path)) return true;
  return screenForScope(scope) === path;
}
