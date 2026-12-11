import { describe, expect, it } from 'vitest';
import { formatAmountInput } from './format';

describe('importe para un campo', () => {
  it('coma decimal, 2 decimales, sin miles', () => {
    expect(formatAmountInput('646.0000')).toBe('646,00');
    expect(formatAmountInput('1234.5')).toBe('1234,50');
    expect(formatAmountInput('0')).toBe('0,00');
  });

  it('hacia arriba al centavo: el monto recibido no queda bajo el total', () => {
    expect(formatAmountInput('73.1482')).toBe('73,15');
    expect(formatAmountInput('73.1401')).toBe('73,15');
    expect(formatAmountInput('73.1400')).toBe('73,14');
  });
});
