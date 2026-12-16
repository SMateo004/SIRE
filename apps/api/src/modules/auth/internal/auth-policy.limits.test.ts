import type { Database } from '@sisrep/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authPolicyOverrides,
  AuthPolicyService,
  DEFAULT_AUTH_POLICY,
  readAuthPolicy,
} from './auth-policy.js';

// Límites del ajuste `auth_policy` y de su caché de 60 s (OLEADA 5, mutación de auth-policy.ts): cada
// tope es una decisión de seguridad, así que se fija: el máximo se acepta, uno más se rechaza, y 0 no.
const MAX: Record<string, number> = {
  windowMinutes: 24 * 60,
  pairDelayThreshold: 100,
  ipDelayThreshold: 10_000,
  maxDelaySeconds: 60,
  accountDelayThreshold: 100,
  maxAccountDelaySeconds: 600,
  knownIpDays: 365,
  alertThreshold: 1_000,
  mfaDelayThreshold: 20,
  maxMfaDelaySeconds: 600,
  mfaLongDelayFailures: 1_000,
  mfaLongDelaySeconds: 24 * 3600,
  mfaLongestDelayFailures: 10_000,
  mfaLongestDelaySeconds: 24 * 3600,
  recoveryCodeMaxFailures: 100,
  recoveryCodeWindowMinutes: 24 * 60,
  mfaAlertThreshold: 1_000,
  stepUpMinutes: 60,
  temporaryPasswordHours: 720,
  idleMinutes: 24 * 60,
  absoluteHours: 7 * 24,
};

describe('topes del ajuste de política de acceso', () => {
  it.each(Object.entries(MAX))('%s: de 1 a %i', (key, max) => {
    expect(authPolicyOverrides.safeParse({ [key]: 1 }).success).toBe(true);
    expect(authPolicyOverrides.safeParse({ [key]: max }).success).toBe(true);
    expect(authPolicyOverrides.safeParse({ [key]: max + 1 }).success).toBe(false);
    expect(authPolicyOverrides.safeParse({ [key]: 0 }).success).toBe(false);
    expect(authPolicyOverrides.safeParse({ [key]: 1.5 }).success).toBe(false);
  });

  it('rechaza claves desconocidas', () => {
    expect(authPolicyOverrides.safeParse({ inventada: 3 }).success).toBe(false);
  });
});

function fakeDb(value: unknown) {
  const where = vi.fn(() => Promise.resolve(value === undefined ? [] : [{ value }]));
  const select = vi.fn(() => ({ from: () => ({ where }) }));
  return { db: { select } as unknown as Database, where };
}

describe('lectura de la política', () => {
  it('mezcla lo que el admin cambió con los valores por defecto', async () => {
    const { db } = fakeDb({ idleMinutes: 5, stepUpMinutes: 2 });
    const policy = await readAuthPolicy(db, 'org-1');
    expect(policy).toEqual({ ...DEFAULT_AUTH_POLICY, idleMinutes: 5, stepUpMinutes: 2 });
  });

  it('un ajuste inválido no rompe nada: valores por defecto', async () => {
    const { db } = fakeDb({ idleMinutes: 99_999 });
    expect(await readAuthPolicy(db, 'org-1')).toEqual(DEFAULT_AUTH_POLICY);
    const { db: empty } = fakeDb(undefined);
    expect(await readAuthPolicy(empty, 'org-1')).toEqual(DEFAULT_AUTH_POLICY);
  });
});

describe('caché de 60 segundos', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('sin organización no consulta nada y devuelve los valores por defecto', async () => {
    const { db, where } = fakeDb({ idleMinutes: 5 });
    const service = new AuthPolicyService(db);
    expect(await service.get(null)).toEqual(DEFAULT_AUTH_POLICY);
    expect(where).not.toHaveBeenCalled();
  });

  it('dentro de los 60 s no vuelve a consultar; a los 60 s exactos, sí', async () => {
    const { db, where } = fakeDb({ idleMinutes: 5 });
    const service = new AuthPolicyService(db);
    await service.get('org-1');
    vi.advanceTimersByTime(59_999);
    await service.get('org-1');
    expect(where).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await service.get('org-1');
    expect(where).toHaveBeenCalledTimes(2);
  });

  it('cada organización tiene su caché', async () => {
    const { db, where } = fakeDb({ idleMinutes: 5 });
    const service = new AuthPolicyService(db);
    await service.get('org-1');
    await service.get('org-2');
    await service.get('org-1');
    expect(where).toHaveBeenCalledTimes(2);
  });
});
