import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ARGON2_PARAMS, generateTemporaryPassword, PasswordHasher } from './password-hasher.js';

// Contraseñas de prueba generadas en cada corrida.
const value = (prefix: string) => `${prefix}-${randomBytes(9).toString('base64url')}`;

describe('PasswordHasher (ADR-019)', () => {
  const hasher = new PasswordHasher();

  it('genera un hash argon2id con los parámetros vigentes y sin la contraseña', async () => {
    const password = value('una-contraseña-larga');
    const stored = await hasher.hash(password);
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(stored).not.toContain(password);
  });

  it('verifica la contraseña correcta y rechaza una incorrecta', async () => {
    const correct = value('correcta');
    const stored = await hasher.hash(correct);
    await expect(hasher.verify(stored, correct)).resolves.toBe(true);
    await expect(hasher.verify(stored, value('incorrecta'))).resolves.toBe(false);
  });

  it('un hash ilegible no lanza: cuenta como no coincidente', async () => {
    await expect(hasher.verify('no-es-un-hash', value('x'))).resolves.toBe(false);
  });

  it('detecta hashes con parámetros más débiles que los vigentes', async () => {
    const weak = new PasswordHasher({ ...ARGON2_PARAMS, memoryCost: 8_192 });
    const old = await weak.hash(value('x'));
    expect(hasher.needsRehash(old)).toBe(true);
    expect(hasher.needsRehash(await hasher.hash(value('x')))).toBe(false);
    expect(hasher.needsRehash('basura')).toBe(true);
  });
});

describe('generateTemporaryPassword', () => {
  it('genera 20 caracteres del alfabeto sin ambiguos, distintos en cada llamada', () => {
    const a = generateTemporaryPassword();
    const b = generateTemporaryPassword();
    expect(a).toHaveLength(20);
    expect(a).toMatch(/^[A-HJ-NP-Za-km-z2-9]{20}$/);
    expect(a).not.toBe(b);
  });
});
