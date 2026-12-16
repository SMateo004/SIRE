import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  COMMON_PASSWORDS_FILE,
  normalizePassword,
  PASSWORD_MIN_SCORE,
  PasswordPolicy,
} from './password-policy.js';

// ADR-024 §2: tests 1 a 3 de la Verificación.
// Ninguna prueba depende de qué puntaje da una contraseña concreta en una versión del estimador: el borde
// se prueba con el puntaje fijado y lo aceptado se genera al azar en cada corrida.
const strong = () => randomBytes(24).toString('base64url');

describe('política de contraseñas (ADR-024)', () => {
  const policy = new PasswordPolicy();
  beforeAll(() => policy.onModuleInit());
  const ctx = { username: 'vendedor1', fullName: 'Juan Pérez', organizationName: 'Repuestos Demo' };

  it('1. NFKC: compuesta y descompuesta dan lo mismo; los dígitos de ancho completo pasan a ASCII', () => {
    expect(normalizePassword('mañana')).toBe(normalizePassword('mañana'));
    expect(normalizePassword('１２３')).toBe('123');
  });

  describe('2. validación', () => {
    it('rechaza menos de 12 y más de 128 caracteres (contados después de NFKC)', () => {
      expect(policy.validate('corta-1', ctx)).toContain('TOO_SHORT');
      expect(policy.validate('a'.repeat(129), ctx)).toContain('TOO_LONG');
    });

    it('rechaza la igual a la actual', () => {
      const current = strong();
      expect(policy.validate(current, { ...ctx, currentPassword: current })).toEqual([
        'SAME_AS_CURRENT',
      ]);
    });

    it('rechaza una de la lista común, también en mayúsculas', () => {
      expect(policy.validate('qwerty123456', ctx)).toContain('COMMON');
      expect(policy.validate('QWERTY123456', ctx)).toContain('COMMON');
      expect(policy.validate('repuestos2026!', ctx)).toContain('COMMON');
    });

    it('rechaza la que contiene el usuario si tiene 4 o más caracteres, y la acepta con 3', () => {
      expect(policy.validate('vendedor1-mostrador-azul', ctx)).toContain('CONTAINS_USERNAME');
      expect(policy.validate(`xyz-${strong()}`, { ...ctx, username: 'xyz' })).toEqual([]);
    });

    it('acepta una clave larga generada al azar', () => {
      expect(policy.validate(strong(), ctx)).toEqual([]);
    });
  });

  describe('3. la lista común', () => {
    it('se carga al arrancar y lleva la atribución en la cabecera', () => {
      const head = readFileSync(COMMON_PASSWORDS_FILE, 'utf8').split('\n').slice(0, 10).join('\n');
      expect(head).toMatch(/Mark Burnett/);
      expect(head).toMatch(/dominio público/);
      expect(head).toMatch(/SecLists/);
    });

    it('sin el archivo, la API no arranca', () => {
      expect(() => new PasswordPolicy(join(tmpdir(), 'no-existe.txt')).onModuleInit()).toThrow();
      const empty = join(mkdtempSync(join(tmpdir(), 'pw-')), 'vacia.txt');
      writeFileSync(empty, '# solo comentarios\n');
      expect(() => new PasswordPolicy(empty).onModuleInit()).toThrow(/vacía/);
    });
  });

  describe('bordes de longitud y usuario (OLEADA 5)', () => {
    const word = (n: number) => 'ñandú-xq'.repeat(40).slice(0, n);
    it('12 caracteres ya no son cortos; 11 sí. 128 caben; 129 no', () => {
      expect(policy.validate(word(11), ctx)).toContain('TOO_SHORT');
      expect(policy.validate(word(12), ctx)).not.toContain('TOO_SHORT');
      expect(policy.validate(word(128), ctx)).not.toContain('TOO_LONG');
      expect(policy.validate(word(129), ctx)).toContain('TOO_LONG');
    });

    it('el borde del puntaje: PASSWORD_MIN_SCORE se acepta y uno menos es TOO_WEAK (estimador fijado)', () => {
      const seen: string[][] = [];
      const withScore = (score: number) => {
        const fixed = new PasswordPolicy(COMMON_PASSWORDS_FILE, (_password, inputs) => {
          seen.push(inputs);
          return score;
        });
        fixed.onModuleInit();
        return fixed;
      };
      const candidate = strong();
      expect(withScore(PASSWORD_MIN_SCORE).validate(candidate, ctx)).toEqual([]);
      expect(withScore(PASSWORD_MIN_SCORE - 1).validate(candidate, ctx)).toEqual(['TOO_WEAK']);
      expect(withScore(4).validate(candidate, ctx)).toEqual([]);
      // El estimador recibe el usuario y las palabras del negocio como pistas.
      expect(seen[0]).toContain(ctx.username);
      expect(seen[0]).toContain('sisrep');
    });

    it('con el estimador real: una repetición se rechaza y una clave aleatoria larga se acepta', () => {
      // Los dos extremos de la escala (0 y 4): no dependen del puntaje exacto de ninguna versión.
      expect(policy.validate('abc'.repeat(5), ctx)).toContain('TOO_WEAK');
      expect(policy.validate(strong(), ctx)).toEqual([]);
    });

    it('sin contraseña actual, o distinta, no es «igual a la actual»', () => {
      const candidate = strong();
      expect(policy.validate(candidate, { ...ctx, currentPassword: null })).toEqual([]);
      expect(policy.validate(candidate, { ...ctx, currentPassword: strong() })).toEqual([]);
      expect(policy.validate(candidate, { ...ctx, currentPassword: candidate })).toContain(
        'SAME_AS_CURRENT',
      );
    });

    it('un usuario de exactamente 4 caracteres ya cuenta; la comparación no distingue mayúsculas', () => {
      expect(policy.validate(`${strong()}-AbCd`, { ...ctx, username: 'abcd' })).toContain(
        'CONTAINS_USERNAME',
      );
      expect(policy.validate(`${strong()}-abc`, { ...ctx, username: 'abc' })).not.toContain(
        'CONTAINS_USERNAME',
      );
    });
  });
});
