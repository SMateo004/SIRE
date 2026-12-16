import { DEFAULT_LOCALE } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import baseCss from './base.css?raw';

describe('CSS base', () => {
  it('importa los tokens', () => {
    expect(baseCss).toContain("@import './tokens.css'");
  });

  it('aplica un contorno de foco visible a todo elemento', () => {
    const rule = /(?:^|\n):focus-visible\s*\{([^}]*)\}/.exec(baseCss)?.[1] ?? '';

    // El grosor sale del token --focus-width (tokens.test.ts exige al menos 3 px).
    expect(rule).toMatch(/outline:\s*var\(--focus-width\) solid var\(--color-focus\)/);
  });

  it('nunca quita el contorno de foco', () => {
    expect(baseCss).not.toMatch(/outline:\s*(none|0)\b/);
  });
});

describe('idioma', () => {
  it('el documento declara el idioma por defecto del sistema', () => {
    expect(indexHtml).toContain(`<html lang="${DEFAULT_LOCALE}">`);
    expect(DEFAULT_LOCALE).toBe('es-BO');
  });
});
