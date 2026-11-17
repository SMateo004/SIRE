import { describe, expect, it } from 'vitest';
import {
  allocateAdditionalCost,
  type AllocationLine,
  CostInputError,
  proratedUnitCost,
  weightedAverageCost,
} from './cost.js';

// Resultados calculados a mano (ADR-004: mayor resto al centavo, empate para la primera línea;
// unitarios y promedio a 6 decimales, half-up).

const line = (value: string, quantity = '1', weight?: string): AllocationLine =>
  weight === undefined ? { value, quantity } : { value, quantity, weight };

describe('prorrateo de costos adicionales', () => {
  it('P1 por valor: 100.00 sobre 300, 200 y 100 → el centavo que sobra va a la línea de mayor resto', () => {
    expect(
      allocateAdditionalCost('100.00', [line('300'), line('200'), line('100')], 'VALUE'),
    ).toEqual(['50.00', '33.33', '16.67']);
  });

  it('P2 por unidad: 45.50 sobre 4, 6 y 3 unidades → partes exactas', () => {
    expect(
      allocateAdditionalCost(
        '45.50',
        [line('999', '4'), line('1', '6'), line('500', '3')],
        'UNITS',
      ),
    ).toEqual(['14.00', '21.00', '10.50']);
  });

  it('P3 por peso: 250.00 sobre 12.5, 7.5 y 0.35 kg → 2 centavos a los dos mayores restos', () => {
    expect(
      allocateAdditionalCost(
        '250.00',
        [line('1', '1', '12.5'), line('1', '9', '7.5'), line('1000', '1', '0.35')],
        'WEIGHT',
      ),
    ).toEqual(['153.56', '92.14', '4.30']);
  });

  it('P4 empate: 0.10 sobre tres líneas iguales → el centavo va a la primera', () => {
    expect(allocateAdditionalCost('0.10', [line('1'), line('1'), line('1')], 'UNITS')).toEqual([
      '0.04',
      '0.03',
      '0.03',
    ]);
  });

  it('P5 empate con 2 centavos: 0.05 sobre tres líneas iguales → a las dos primeras', () => {
    expect(allocateAdditionalCost('0.05', [line('1'), line('1'), line('1')], 'VALUE')).toEqual([
      '0.02',
      '0.02',
      '0.01',
    ]);
  });

  it('P6 un total de 0.00 da 0.00 a cada línea', () => {
    expect(allocateAdditionalCost('0.00', [line('5'), line('7')], 'VALUE')).toEqual([
      '0.00',
      '0.00',
    ]);
  });

  it.each([
    ['un total negativo', '-1.00', [line('1')], 'VALUE'],
    ['un total con más de 2 decimales', '10.005', [line('1')], 'VALUE'],
    ['un total que no es número', '10,00', [line('1')], 'VALUE'],
    ['sin líneas', '10.00', [], 'VALUE'],
    ['un valor negativo', '10.00', [line('-5'), line('5')], 'VALUE'],
    ['valores que suman cero', '10.00', [line('0'), line('0')], 'VALUE'],
    ['una cantidad negativa', '10.00', [line('1', '-1'), line('1', '2')], 'UNITS'],
    ['por peso, una línea sin peso', '10.00', [line('1', '1', '2'), line('1')], 'WEIGHT'],
  ] as const)('rechaza %s', (_case, total, lines, method) => {
    expect(() => allocateAdditionalCost(total, lines, method)).toThrow(CostInputError);
  });
});

describe('costo unitario prorrateado', () => {
  it('U1 (300.00 + 50.00) / 4 = 87.500000', () => {
    expect(proratedUnitCost('300.00', '50.00', '4')).toBe('87.500000');
  });

  it('U2 (200.00 + 33.33) / 3 = 77.776666… → 77.776667', () => {
    expect(proratedUnitCost('200.00', '33.33', '3')).toBe('77.776667');
  });

  it.each([
    ['cantidad cero', '10.00', '1.00', '0'],
    ['valor negativo', '-10.00', '1.00', '1'],
  ])('rechaza %s', (_case, value, allocated, quantity) => {
    expect(() => proratedUnitCost(value, allocated, quantity)).toThrow(CostInputError);
  });
});

describe('costo promedio ponderado', () => {
  it('A1 10 a 50 + 5 a 62 = 810 / 15 = 54.000000', () => {
    expect(weightedAverageCost('10', '50', '5', '62')).toBe('54.000000');
  });

  it('A2 3 a 10 + 4 a 12.5 = 80 / 7 = 11.4285714… → 11.428571', () => {
    expect(weightedAverageCost('3', '10', '4', '12.5')).toBe('11.428571');
  });

  it('A3 la mitad exacta redondea hacia arriba: 0.0000025 → 0.000003', () => {
    expect(weightedAverageCost('1', '0.000002', '1', '0.000003')).toBe('0.000003');
  });

  it('A4 con saldo 0, el promedio es el costo de la entrada', () => {
    expect(weightedAverageCost('0', '0', '8', '15.25')).toBe('15.250000');
  });

  it('A5 cantidades fraccionarias: 2.5 a 10 + 0.5 a 16 = 33 / 3 = 11.000000', () => {
    expect(weightedAverageCost('2.5', '10', '0.5', '16')).toBe('11.000000');
  });

  it.each([
    ['saldo negativo', '-1', '10', '5', '10'],
    ['entrada cero', '10', '10', '0', '10'],
    ['entrada negativa', '10', '10', '-2', '10'],
    ['costo de entrada negativo', '10', '10', '2', '-10'],
    ['costo promedio negativo', '10', '-10', '2', '10'],
  ])('rechaza %s', (_case, stock, average, incoming, incomingCost) => {
    expect(() => weightedAverageCost(stock, average, incoming, incomingCost)).toThrow(
      CostInputError,
    );
  });
});
