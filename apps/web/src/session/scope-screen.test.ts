import { TOKEN_SCOPES } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { LOGIN_PATH, screenForScope } from './scope-screen';

describe('screenForScope', () => {
  it.each([
    ['full', '/'],
    ['password_change', '/cambiar-contrasena'],
    ['mfa_enroll', '/enrolar-2fa'],
    ['mfa_verify', '/verificar-2fa'],
  ] as const)('%s va a %s', (scope, path) => {
    expect(screenForScope(scope)).toBe(path);
  });

  it('sin sesión va al login', () => {
    expect(screenForScope(null)).toBe(LOGIN_PATH);
  });

  it('cubre todos los alcances, cada uno con su propia pantalla y ninguno el login', () => {
    const screens = TOKEN_SCOPES.map(screenForScope);

    expect(new Set(screens).size).toBe(TOKEN_SCOPES.length);
    expect(screens).not.toContain(LOGIN_PATH);
  });
});
