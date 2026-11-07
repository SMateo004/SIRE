import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyedHash, openSecret, sealSecret } from './secret-box.js';
import { base32Encode, otpauthUri, totpCode, totpStep, verifyTotp } from './totp.js';

// ADR-020 §1: vectores de prueba del Apéndice B de RFC 6238 (SHA-1, 8 dígitos).
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(RFC_VECTORS)('vector del Apéndice B: t=%i → %s', (seconds, expected) => {
    expect(totpCode(RFC_SECRET, totpStep(seconds * 1000), 8)).toBe(expected);
  });

  it('acepta ±1 paso y rechaza ±2', () => {
    const now = 1_800_000_000_000;
    const step = totpStep(now);
    for (const offset of [-1, 0, 1]) {
      expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + offset), now, null)).toBe(
        step + offset,
      );
    }
    for (const offset of [-2, 2]) {
      expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + offset), now, null)).toBeNull();
    }
  });

  it('rechaza un código del mismo paso o de uno anterior al último usado', () => {
    const now = 1_800_000_000_000;
    const step = totpStep(now);
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, step - 1)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, step - 1)).toBe(step);
  });

  it('rechaza formatos que no son 6 dígitos', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', '12 345']) {
      expect(verifyTotp(RFC_SECRET, code, Date.now(), null)).toBeNull();
    }
  });

  it('base32 y la URI otpauth', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    const uri = otpauthUri(RFC_SECRET, 'admin');
    expect(uri).toMatch(/^otpauth:\/\/totp\/SIS%20REP%3Aadmin\?/);
    expect(uri).toContain(`secret=${base32Encode(RFC_SECRET)}`);
    expect(uri).toContain('issuer=SIS+REP');
  });
});

describe('cifrado del secreto y HMAC', () => {
  const ring = { current: { id: 'k2', key: randomBytes(32) } };

  it('cifra y descifra; el texto cifrado no contiene el secreto', () => {
    const secret = randomBytes(20);
    const sealed = sealSecret(ring, secret);
    expect(sealed.includes(secret)).toBe(false);
    expect(openSecret(ring, sealed).equals(secret)).toBe(true);
  });

  it('con otra llave no descifra, y una alteración se detecta', () => {
    const sealed = sealSecret(ring, randomBytes(20));
    expect(() => openSecret({ current: { id: 'k2', key: randomBytes(32) } }, sealed)).toThrow();
    expect(() => openSecret({ current: { id: 'otra', key: randomBytes(32) } }, sealed)).toThrow(
      /llave/,
    );
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => openSecret(ring, tampered)).toThrow();
  });

  it('rotación: lo cifrado con la llave anterior se descifra mientras esté configurada', () => {
    const old = { current: { id: 'k1', key: randomBytes(32) } };
    const sealed = sealSecret(old, Buffer.from('secreto'));
    const rotated = { current: { id: 'k2', key: randomBytes(32) }, previous: old.current };
    expect(openSecret(rotated, sealed).toString()).toBe('secreto');
  });

  it('el HMAC depende de la llave', () => {
    expect(keyedHash(ring.current.key, 'ABCD').equals(keyedHash(randomBytes(32), 'ABCD'))).toBe(
      false,
    );
  });
});
