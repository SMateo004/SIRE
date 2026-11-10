import type { TokenScope } from '@sisrep/shared';

export const LOGIN_PATH = '/entrar';

const PATH_BY_SCOPE = {
  full: '/',
  password_change: '/cambiar-contrasena',
  mfa_enroll: '/enrolar-2fa',
  mfa_verify: '/verificar-2fa',
} as const satisfies Record<TokenScope, string>;

export type ScreenPath = (typeof PATH_BY_SCOPE)[TokenScope] | typeof LOGIN_PATH;

/** La única pantalla a la que puede entrar cada alcance; sin sesión (null), el login. */
export function screenForScope(scope: TokenScope | null): ScreenPath {
  return scope === null ? LOGIN_PATH : PATH_BY_SCOPE[scope];
}
