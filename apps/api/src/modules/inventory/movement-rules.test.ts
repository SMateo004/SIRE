import { describe, expect, it } from 'vitest';
import { isEntry, reversedQuantity, signedQuantity } from './internal/movement-rules.js';

describe('signo de los movimientos del kardex', () => {
  it('la compra y la devolución entran; la venta sale', () => {
    expect(signedQuantity('PURCHASE_ENTRY', '3')).toBe('3');
    expect(signedQuantity('RETURN', '2')).toBe('2');
    expect(signedQuantity('SALE_EXIT', '4')).toBe('-4');
    expect(isEntry(signedQuantity('SALE_EXIT', '4'))).toBe(false);
    expect(isEntry(signedQuantity('PURCHASE_ENTRY', '1'))).toBe(true);
  });

  it('el ajuste y la anulación conservan el signo que traen', () => {
    expect(signedQuantity('ADJUSTMENT', '-2')).toBe('-2');
    expect(signedQuantity('ADJUSTMENT', '5')).toBe('5');
    expect(signedQuantity('CANCELLATION', '-7')).toBe('-7');
  });

  it('la anulación invierte el movimiento original', () => {
    expect(reversedQuantity('4')).toBe('-4');
    expect(reversedQuantity('-4')).toBe('4');
  });

  it('una cantidad cero, negativa en compra o venta, o que no es número se rechaza', () => {
    expect(() => signedQuantity('ADJUSTMENT', '0')).toThrow();
    expect(() => signedQuantity('PURCHASE_ENTRY', '-1')).toThrow();
    expect(() => signedQuantity('SALE_EXIT', '-1')).toThrow();
    expect(() => signedQuantity('SALE_EXIT', 'abc')).toThrow();
  });
});

describe('salidas con signo equivocado (OLEADA 5)', () => {
  it('las salidas de traslado y tránsito rechazan una cantidad negativa', () => {
    expect(() => signedQuantity('TRANSFER_OUT', '-5')).toThrow();
    expect(() => signedQuantity('TRANSIT_OUT', '-5')).toThrow();
    expect(() => signedQuantity('SALE_EXIT', '-5')).toThrow();
    expect(signedQuantity('TRANSFER_OUT', '5')).toBe('-5');
  });
});
