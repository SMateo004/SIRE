import { describe, expect, it } from 'vitest';
import css from './EnrollMfaScreen.module.css?raw';

const codesRule = /\.codes\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';

// Visto en la prueba real: en dos columnas, cada código se partía en dos líneas y se copiaba mal.
describe('lista de códigos de recuperación', () => {
  it('cada código queda en una sola línea', () => {
    expect(codesRule).toMatch(/white-space:\s*nowrap/);
  });

  it('va en una sola columna', () => {
    expect(codesRule).not.toMatch(/grid-template-columns/);
  });
});
