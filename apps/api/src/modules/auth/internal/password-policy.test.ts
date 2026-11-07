import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS_FILE, normalizePassword, PasswordPolicy } from './password-policy.js';

// ADR-024 §2: tests 1 a 3 de la Verificación.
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
      const current = 'mostrador-azul-llanta-79';
      expect(policy.validate(current, { ...ctx, currentPassword: current })).toEqual([
        'SAME_AS_CURRENT',
      ]);
    });

    it('rechaza una de la lista común, también en mayúsculas', () => {
      expect(policy.validate('qwerty123456', ctx)).toContain('COMMON');
      expect(policy.validate('QWERTY123456', ctx)).toContain('COMMON');
      expect(policy.validate('repuestos2026!', ctx)).toContain('COMMON');
    });

    it('rechaza lo que el estimador puntúa por debajo de 3', () => {
      expect(policy.validate('Cochabamba2026', ctx)).toContain('TOO_WEAK');
      expect(policy.validate('santacruz-1234', ctx)).toContain('TOO_WEAK');
    });

    it('rechaza la que contiene el usuario si tiene 4 o más caracteres, y la acepta con 3', () => {
      expect(policy.validate('vendedor1-mostrador-azul', ctx)).toContain('CONTAINS_USERNAME');
      expect(policy.validate('xyz-mostrador-azul-llanta', { ...ctx, username: 'xyz' })).toEqual([]);
    });

    it('acepta una frase larga y poco común', () => {
      expect(policy.validate('mostrador-azul-llanta-79', ctx)).toEqual([]);
      expect(policy.validate('correcto caballo bateria grapa', ctx)).toEqual([]);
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
});
