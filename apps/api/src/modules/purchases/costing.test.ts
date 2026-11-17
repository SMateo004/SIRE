import { allocateExtraCosts, realUnitCosts, weightedAverageCost } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';

// Casos calculados a mano (docs/informes/inventario-compras.md, "Casos numéricos"). Reglas
// [SUPUESTO del responsable, 2026-11-17]: los costos adicionales se reparten al centavo, mitad al par,
// y el residuo del redondeo va al ítem de mayor valor (cantidad × costo unitario; con empate, el
// primero). El costo unitario real y el promedio se guardan con 4 decimales, mitad al par.

const items = [
  { quantity: '4', unitCost: '2.5000' }, // valor 10
  { quantity: '2', unitCost: '10.0000' }, // valor 20: el de mayor valor
  { quantity: '1', unitCost: '10.0000' }, // valor 10
];

describe('prorrateo de costos adicionales', () => {
  it('por valor, con residuo: 0,10 Bs sobre valores 10/20/10 da 0,02 / 0,06 / 0,02', () => {
    // Exacto: 0,025 / 0,05 / 0,025 → al centavo mitad al par: 0,02 / 0,05 / 0,02 = 0,09.
    // Falta 0,01: va al ítem de mayor valor (el segundo).
    expect(allocateExtraCosts(items, [{ amount: '0.10', method: 'BY_VALUE' }])).toEqual([
      '0.02',
      '0.06',
      '0.02',
    ]);
  });

  it('por unidad, con residuo: 0,10 Bs sobre 1/1/1 unidades va 0,04 al de mayor valor, no al primero', () => {
    const oneEach = [
      { quantity: '1', unitCost: '10.0000' },
      { quantity: '1', unitCost: '20.0000' },
      { quantity: '1', unitCost: '10.0000' },
    ];
    // Exacto: 0,0333… cada uno → 0,03 × 3 = 0,09; el 0,01 va al de 20 Bs.
    expect(allocateExtraCosts(oneEach, [{ amount: '0.10', method: 'BY_UNIT' }])).toEqual([
      '0.03',
      '0.04',
      '0.03',
    ]);
  });

  it('con empate de valor, el residuo va al primero de los empatados', () => {
    const equal = [
      { quantity: '1', unitCost: '10.0000' },
      { quantity: '1', unitCost: '10.0000' },
      { quantity: '1', unitCost: '10.0000' },
    ];
    expect(allocateExtraCosts(equal, [{ amount: '10.00', method: 'BY_VALUE' }])).toEqual([
      '3.34',
      '3.33',
      '3.33',
    ]);
  });

  it('flete por valor y aduana por unidad en la misma compra se suman por ítem', () => {
    // Por unidad, 0,10 sobre 4/2/1 unidades: 0,0571 / 0,0286 / 0,0143 → 0,06 / 0,03 / 0,01, sin residuo.
    expect(
      allocateExtraCosts(items, [
        { amount: '0.10', method: 'BY_VALUE' },
        { amount: '0.10', method: 'BY_UNIT' },
      ]),
    ).toEqual(['0.08', '0.09', '0.03']);
  });

  it('la suma prorrateada es siempre igual al total, al centavo (1.000 compras al azar)', () => {
    let seed = 20261117;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let run = 0; run < 1_000; run++) {
      const lines = Array.from({ length: 1 + Math.floor(random() * 8) }, () => ({
        quantity: String(1 + Math.floor(random() * 50)),
        unitCost: (random() * 500).toFixed(4),
      }));
      const extras = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({
        amount: (random() * 1_000).toFixed(2),
        method: random() < 0.5 ? ('BY_VALUE' as const) : ('BY_UNIT' as const),
      }));
      const allocated = allocateExtraCosts(lines, extras);
      const cents = (text: string) => Math.round(Number(text) * 100);
      expect(allocated.reduce((sum, a) => sum + cents(a), 0)).toBe(
        extras.reduce((sum, e) => sum + cents(e.amount), 0),
      );
      for (const a of allocated) expect(cents(a)).toBeGreaterThanOrEqual(0);
    }
  });

  it('por valor con valor total 0 no se puede repartir', () => {
    expect(() =>
      allocateExtraCosts(
        [{ quantity: '1', unitCost: '0.0000' }],
        [{ amount: '1.00', method: 'BY_VALUE' }],
      ),
    ).toThrow(/valor/);
  });
});

describe('costo unitario real', () => {
  it('(valor de la línea + prorrateo) / cantidad, con 4 decimales', () => {
    // A: (10 + 0,08) / 4 = 2,52 · B: (20 + 0,09) / 2 = 10,045 · C: (10 + 0,03) / 1 = 10,03.
    expect(realUnitCosts(items, ['0.08', '0.09', '0.03'])).toEqual([
      '2.5200',
      '10.0450',
      '10.0300',
    ]);
    // (3 + 0,01) / 3 = 1,00333… → 1,0033.
    expect(realUnitCosts([{ quantity: '3', unitCost: '1.0000' }], ['0.01'])).toEqual(['1.0033']);
  });
});

describe('costo promedio ponderado', () => {
  it('tres compras a distinto costo: 10 a 5, 5 a 8 y 3 a 7,3333', () => {
    // (0 + 10×5) / 10 = 5 → (10×5 + 5×8) / 15 = 6 → (15×6 + 3×7,3333) / 18 = 6,22221666… → 6,2222.
    const first = weightedAverageCost({ stock: '0', average: null }, '10', '5.0000');
    expect(first).toBe('5.0000');
    const second = weightedAverageCost({ stock: '10', average: first }, '5', '8.0000');
    expect(second).toBe('6.0000');
    expect(weightedAverageCost({ stock: '15', average: second }, '3', '7.3333')).toBe('6.2222');
  });

  it('compra tras salidas: el promedio pondera solo el saldo que queda', () => {
    // 10 a 5; salen 4 (saldo 6, promedio 5); entran 6 a 8 → (6×5 + 6×8) / 12 = 6,5.
    expect(weightedAverageCost({ stock: '6', average: '5.0000' }, '6', '8.0000')).toBe('6.5000');
    // Con saldo 0 el promedio arranca de nuevo en el costo de la compra.
    expect(weightedAverageCost({ stock: '0', average: '6.5000' }, '2', '9.0000')).toBe('9.0000');
  });

  it('mitad al par, con decimal exacto: 1 a 1,0004 y 1 a 3,3333 da 2,16685 → 2,1668', () => {
    expect(weightedAverageCost({ stock: '1', average: '1.0004' }, '1', '3.3333')).toBe('2.1668');
    expect(weightedAverageCost({ stock: '1', average: '1.0000' }, '1', '1.0001')).toBe('1.0000');
  });
});
