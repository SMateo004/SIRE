import { describe, expect, it } from 'vitest';
import {
  extraInput,
  type GuidedDraft,
  localUnitCost,
  missingFields,
  quantityInput,
} from './guided-rules';

const complete: GuidedDraft = {
  name: 'Amortiguador',
  location: 'A-1',
  quantity: '10',
  purchaseCost: '38,50',
  freight: '10',
  customs: '12,50',
  other: '',
  mode: 'MARGIN',
  targetMargin: '25',
  price: '',
};

describe('lo que falta para crear', () => {
  it('completo: nada', () => {
    expect(missingFields(complete)).toEqual([]);
  });

  it('cada obligatorio vacío aparece con su nombre', () => {
    expect(
      missingFields({
        ...complete,
        name: '  ',
        location: '',
        quantity: '',
        purchaseCost: '',
        targetMargin: '',
      }),
    ).toEqual([
      'Nombre',
      'Ubicación',
      'Cantidad inicial',
      'Precio de compra unitario',
      'Precio final',
    ]);
  });

  it('valores inválidos cuentan como faltantes', () => {
    expect(missingFields({ ...complete, quantity: '0' })).toEqual(['Cantidad inicial']);
    expect(missingFields({ ...complete, quantity: '2,5' })).toEqual(['Cantidad inicial']);
    expect(missingFields({ ...complete, purchaseCost: '0' })).toEqual([
      'Precio de compra unitario',
    ]);
    expect(missingFields({ ...complete, customs: '1,234' })).toEqual([
      'Aduana (hasta 2 decimales)',
    ]);
    expect(missingFields({ ...complete, targetMargin: '100' })).toEqual(['Precio final']);
    // El margen se escribe con coma, como en el mostrador.
    expect(missingFields({ ...complete, targetMargin: '21,56' })).toEqual([]);
  });

  it('el precio final depende del modo: margen objetivo o precio escrito', () => {
    expect(missingFields({ ...complete, mode: 'PRICE' })).toEqual(['Precio final']);
    expect(missingFields({ ...complete, mode: 'PRICE', price: '65,26' })).toEqual([]);
    expect(missingFields({ ...complete, mode: 'PRICE', price: '0' })).toEqual(['Precio final']);
  });
});

describe('montos y cantidades', () => {
  it('flete, aduana y otros: vacío es 0, hasta 2 decimales, coma o punto', () => {
    expect(extraInput('')).toBe('0');
    expect(extraInput('12,50')).toBe('12.50');
    expect(extraInput('1.234,5')).toBe('1234.5');
    expect(extraInput('007')).toBe('7');
    expect(extraInput('1,234')).toBeNull();
    expect(extraInput('-3')).toBeNull();
  });

  it('cantidad entera mayor que 0', () => {
    expect(quantityInput(' 10 ')).toBe('10');
    expect(quantityInput('0')).toBeNull();
    expect(quantityInput('1.5')).toBeNull();
  });
});

describe('costo unitario mientras se escribe (el prorrateo de compras)', () => {
  it('compra + (flete + aduana + otros) ÷ cantidad, 4 decimales', () => {
    expect(localUnitCost(complete)).toEqual({
      purchaseCost: '38.50',
      quantity: '10',
      extrasTotal: '22.50',
      unitCost: '40.7500',
    });
    // (3 × 10,3333 + 1) ÷ 3 = 10,66663333…
    expect(
      localUnitCost({
        ...complete,
        purchaseCost: '10,3333',
        quantity: '3',
        freight: '1',
        customs: '',
      })?.unitCost,
    ).toBe('10.6666');
  });

  it('sin costos de ingreso es la compra; con un dato inválido, nada', () => {
    expect(localUnitCost({ ...complete, freight: '', customs: '' })).toMatchObject({
      unitCost: '38.5000',
      extrasTotal: '0.00',
    });
    expect(localUnitCost({ ...complete, quantity: '' })).toBeNull();
    expect(localUnitCost({ ...complete, other: 'abc' })).toBeNull();
  });
});
