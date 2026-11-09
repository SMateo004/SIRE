import { describe, expect, it } from 'vitest';

const stylesheets = import.meta.glob<string>('../**/*.css', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const checked = Object.entries(stylesheets)
  .filter(([path]) => !path.endsWith('/tokens.css'))
  .map(([path, css]) => [path, css.replace(/\/\*[\s\S]*?\*\//g, '')] as const);

describe('CSS sin valores literales (ADR-010)', () => {
  it('revisa las hojas de estilo del sistema de diseño', () => {
    expect(checked.map(([path]) => path)).toEqual(
      expect.arrayContaining(['./base.css', './Button.module.css', './Field.module.css']),
    );
  });

  it.each(checked)('%s no fija colores ni duraciones', (_path, css) => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/i);
    expect(css).not.toMatch(/:\s*(white|black|red|green|blue|gray|grey)\b/i);
    expect(css).not.toMatch(/(^|[\s,:])\d*\.?\d+m?s\b/);
  });
});
