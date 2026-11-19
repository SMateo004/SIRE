import { describe, expect, it } from 'vitest';
import { sameRate } from './internal/rates.js';

// Tasas como texto, sin float (CLAUDE.md §8): la base devuelve 4 decimales y el cliente puede
// mandar menos.
describe('sameRate', () => {
  it.each([
    ['0.25', '0.2500'],
    ['0.2', '0.20'],
    ['0', '0.0000'],
    ['0.1800', '0.18'],
  ])('%s y %s son la misma tasa', (a, b) => {
    expect(sameRate(a, b)).toBe(true);
    expect(sameRate(b, a)).toBe(true);
  });

  it.each([
    ['0.25', '0.2501'],
    ['0.2', '0.02'],
    ['0.1', '0.01'],
    ['0', '0.0001'],
  ])('%s y %s son distintas', (a, b) => {
    expect(sameRate(a, b)).toBe(false);
  });
});
