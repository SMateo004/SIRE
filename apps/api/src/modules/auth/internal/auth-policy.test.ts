import { describe, expect, it } from 'vitest';
import { type AuthPolicy, DEFAULT_AUTH_POLICY, mfaDelaySecondsFor } from './auth-policy.js';

describe('espera del 2FA (R-04)', () => {
  const policy: AuthPolicy = { ...DEFAULT_AUTH_POLICY };
  const delays = (counts: number[]) => counts.map((n) => mfaDelaySecondsFor(n, policy));

  it('sin espera hasta el 3.er fallo; luego 1, 2, 4… s con tope de 60 s', () => {
    expect(delays([0, 1, 2, 3, 4, 5, 8, 9, 19])).toEqual([0, 0, 0, 1, 2, 4, 32, 60, 60]);
  });

  it('con 20 fallos acumulados, 15 min; con 50, 1 h', () => {
    expect(delays([20, 21, 49, 50, 500])).toEqual([900, 900, 900, 3600, 3600]);
  });
});
