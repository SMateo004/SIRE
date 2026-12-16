import { describe, expect, it } from 'vitest';
import tokensCss from './tokens.css?raw';

const rootBlock = /:root\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? '';
const rootTokens = new Map(
  [...rootBlock.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]]),
);

function token(name: string): string {
  const value = rootTokens.get(name);
  if (value === undefined) throw new Error(`Falta el token ${name}`);
  return value.trim();
}

function luminance(hex: string): number {
  const channels = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)?.slice(1);
  if (!channels) throw new Error(`Color no admitido: ${hex}`);
  const [r = 0, g = 0, b = 0] = channels.map((channel) => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(token(foreground)), luminance(token(background))].sort(
    (a, b) => b - a,
  ) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

function motionTokens(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/(--motion-[\w-]+):\s*([^;]+);/g)].map((match) => [
      match[1] as string,
      (match[2] as string).trim(),
    ]),
  );
}

const rootMotion = motionTokens(rootBlock);

describe('tokens de movimiento', () => {
  it('existen y ninguno supera 200 ms', () => {
    expect(rootMotion.size).toBeGreaterThan(0);
    for (const value of rootMotion.values()) {
      expect(value).toMatch(/^\d+ms$/);
      expect(parseInt(value, 10)).toBeLessThanOrEqual(200);
    }
  });

  it.each([
    [
      'prefers-reduced-motion',
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{([^}]*)\}/,
    ],
    ['mostrador', /\[data-mode='counter'\]\s*\{([^}]*)\}/],
  ])('con %s todas las duraciones valen 0', (_name, blockPattern) => {
    const overrides = motionTokens(blockPattern.exec(tokensCss)?.[1] ?? '');

    expect([...overrides.keys()].sort()).toEqual([...rootMotion.keys()].sort());
    expect(new Set(overrides.values())).toEqual(new Set(['0ms']));
  });
});

describe('foco visible', () => {
  it('el contorno de foco mide al menos 3 px', () => {
    expect(parseFloat(token('--focus-width'))).toBeGreaterThanOrEqual(3);
  });
});

describe('objetivos interactivos', () => {
  it('el tamaño mínimo llega a 44 px', () => {
    expect(parseFloat(token('--size-target')) * 16).toBeGreaterThanOrEqual(44);
  });
});

describe('contraste AA de los tokens de color', () => {
  it.each([
    ['--color-text', '--color-bg'],
    ['--color-text', '--color-surface'],
    ['--color-text-muted', '--color-bg'],
    ['--color-text-muted', '--color-surface'],
    ['--color-on-accent', '--color-accent'],
    ['--color-on-accent', '--color-accent-hover'],
    ['--color-warning-text', '--color-warning-bg'],
    ['--color-danger', '--color-surface'],
    ['--color-danger', '--color-danger-bg'],
    ['--color-success', '--color-surface'],
    ['--color-success', '--color-success-bg'],
    ['--color-text-muted', '--color-surface-alt'],
    ['--color-text', '--color-accent-soft'],
    ['--color-text-muted', '--color-accent-soft'],
    ['--color-accent', '--color-accent-soft'],
    ['--color-on-strong', '--color-strong-bg'],
  ])('texto %s sobre %s llega a 4,5:1', (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['--color-border-control', '--color-surface'],
    ['--color-border-control', '--color-bg'],
    ['--color-focus', '--color-surface'],
    ['--color-focus', '--color-bg'],
    ['--color-accent', '--color-surface'],
    ['--color-focus', '--color-accent-soft'],
    ['--color-border-control', '--color-accent-soft'],
  ])('elemento de interfaz %s sobre %s llega a 3:1', (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(3);
  });
});
