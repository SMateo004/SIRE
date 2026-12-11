import {
  allocateExtraCosts,
  averageAfterReversal,
  realUnitCosts,
  weightedAverageCost,
} from '@sisrep/shared';
import { describe, expect, it } from 'vitest';

// Casos calculados a mano (docs/informes/inventario-compras.md, "Casos numéricos"). Reglas de
// ADR-004 (C-4 y C-5 resueltas el 2026-11-17): los costos adicionales se reparten con el método del
// mayor resto (parte exacta truncada al centavo; los centavos que faltan, a los mayores restos; con
// empate, a la primera línea). El costo unitario real y el promedio: 4 decimales, mitad hacia arriba.

const items = [
  { quantity: '4', unitCost: '2.5000' }, // valor 10
  { quantity: '2', unitCost: '10.0000' }, // valor 20
  { quantity: '1', unitCost: '10.0000' }, // valor 10
];

describe('prorrateo de costos adicionales (mayor resto, ADR-004)', () => {
  it('por valor: 0,10 Bs sobre valores 10/20/10 da 0,03 / 0,05 / 0,02', () => {
    // Exacto: 0,025 / 0,05 / 0,025 → truncado: 0,02 / 0,05 / 0,02 = 0,09. Falta 0,01.
    // Restos: 0,005 / 0 / 0,005: empatan la primera y la tercera, y gana la primera.
    expect(allocateExtraCosts(items, [{ amount: '0.10', method: 'BY_VALUE' }])).toEqual([
      '0.03',
      '0.05',
      '0.02',
    ]);
  });

  it('por unidad, restos iguales: el centavo va a la primera línea aunque otra valga más', () => {
    const oneEach = [
      { quantity: '1', unitCost: '10.0000' },
      { quantity: '1', unitCost: '20.0000' },
      { quantity: '1', unitCost: '10.0000' },
    ];
    // Exacto: 0,0333… cada una → 0,03 × 3 = 0,09; el resto es igual en las tres: va a la primera.
    expect(allocateExtraCosts(oneEach, [{ amount: '0.10', method: 'BY_UNIT' }])).toEqual([
      '0.04',
      '0.03',
      '0.03',
    ]);
  });

  it('el centavo va al mayor resto, no a la primera línea ni a la de mayor valor', () => {
    // Por unidad 0,10 sobre 4/2/1: exacto 0,057142… / 0,028571… / 0,014285…
    // Truncado 0,05 / 0,02 / 0,01 = 0,08: faltan 2 centavos. Restos 0,0071 / 0,0086 / 0,0043:
    // el primer centavo va a la segunda línea, el segundo a la primera.
    expect(allocateExtraCosts(items, [{ amount: '0.10', method: 'BY_UNIT' }])).toEqual([
      '0.06',
      '0.03',
      '0.01',
    ]);
  });

  it('el mayor resto puede estar en la última línea (agregado por la mutación A-M03)', () => {
    // Por unidad 0,10 sobre 3/3/1: exacto 0,0428… / 0,0428… / 0,0142… → truncado 0,04 / 0,04 / 0,01.
    // Falta 1 centavo; restos 0,0029 / 0,0029 / 0,0043: va a la tercera, no a la primera.
    const lastWins = [
      { quantity: '3', unitCost: '1.0000' },
      { quantity: '3', unitCost: '1.0000' },
      { quantity: '1', unitCost: '1.0000' },
    ];
    expect(allocateExtraCosts(lastWins, [{ amount: '0.10', method: 'BY_UNIT' }])).toEqual([
      '0.04',
      '0.04',
      '0.02',
    ]);
  });

  it('un importe con fracción de centavo se rechaza', () => {
    expect(() => allocateExtraCosts(items, [{ amount: '0.105', method: 'BY_UNIT' }])).toThrow(
      /centavos/,
    );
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
    // Flete 0,03 / 0,05 / 0,02 + aduana 0,06 / 0,03 / 0,01 = 0,09 / 0,08 / 0,03.
    expect(
      allocateExtraCosts(items, [
        { amount: '0.10', method: 'BY_VALUE' },
        { amount: '0.10', method: 'BY_UNIT' },
      ]),
    ).toEqual(['0.09', '0.08', '0.03']);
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
    // A: (10 + 0,09) / 4 = 2,5225 · B: (20 + 0,08) / 2 = 10,04 · C: (10 + 0,03) / 1 = 10,03.
    expect(realUnitCosts(items, ['0.09', '0.08', '0.03'])).toEqual([
      '2.5225',
      '10.0400',
      '10.0300',
    ]);
    // Mitad hacia arriba al cuarto decimal: (1 + 0,00005 × 2) / 2 = 0,50005 → 0,5001.
    expect(realUnitCosts([{ quantity: '2', unitCost: '0.5000' }], ['0.0001'])).toEqual(['0.5001']);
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

  it('mitad hacia arriba, con decimal exacto: 1 a 1,0004 y 1 a 3,3333 da 2,16685 → 2,1669', () => {
    expect(weightedAverageCost({ stock: '1', average: '1.0004' }, '1', '3.3333')).toBe('2.1669');
    // 1,00005 → 1,0001 (mitad al par habría dado 1,0000).
    expect(weightedAverageCost({ stock: '1', average: '1.0000' }, '1', '1.0001')).toBe('1.0001');
  });

  it('el error binario de `number` no cambia el redondeo (agregado por la mutación A-M06)', () => {
    // (1 × 1,0000 + 1 × 4,0013) / 2 = 2,50065 exacto → 2,5007. Con `number`, 2,50065 × 10.000 da
    // 25006,4999… y Math.round deja 2,5006.
    expect(weightedAverageCost({ stock: '1', average: '1.0000' }, '1', '4.0013')).toBe('2.5007');
  });
});

describe('promedio al anular una entrada [SUPUESTO IC-11]', () => {
  // Regla: se retira la cantidad a su costo original, (S × A − q × c) / (S − q), con 4 decimales
  // mitad hacia arriba. Con saldo restante 0 el promedio no cambia; si daría negativo, no hay regla
  // válida y la anulación se rechaza (null).
  it('sin movimientos en el medio vuelve exactamente al promedio de antes: 20 a 6,5 − 10 a 8 = 5', () => {
    // 10 a 5 y 10 a 8 dieron 6,5; anular la segunda: (130 − 80) / 10 = 5.
    expect(averageAfterReversal({ stock: '20', average: '6.5000' }, '10', '8.0000')).toBe('5.0000');
  });

  it('con una salida en el medio no vuelve al de antes: 15 a 6,5 − 10 a 8 = 3,5', () => {
    // Salieron 5 al promedio 6,5: quedan 15 por 97,5. Retirar 10 a 8: (97,5 − 80) / 5 = 3,5.
    expect(averageAfterReversal({ stock: '15', average: '6.5000' }, '10', '8.0000')).toBe('3.5000');
  });

  // Mitad hacia arriba, como el resto del costeo (C-4, C-6; ADR-004).
  it('mitad hacia arriba: (3 × 1,0003 − 1 × 1) / 2 = 1,00045 → 1,0005', () => {
    expect(averageAfterReversal({ stock: '3', average: '1.0003' }, '1', '1.0000')).toBe('1.0005');
  });

  it('si el saldo queda en 0, el promedio no cambia', () => {
    expect(averageAfterReversal({ stock: '10', average: '5.0000' }, '10', '5.0000')).toBe('5.0000');
  });

  it('si daría negativo, no hay promedio válido: (11 × 7 − 10 × 12) / 1 = −43', () => {
    expect(averageAfterReversal({ stock: '11', average: '7.0000' }, '10', '12.0000')).toBeNull();
  });
});

describe('bordes del costeo (OLEADA 5, supervivientes de la mutación)', () => {
  it('con restos iguales, los centavos que faltan van a las primeras líneas', () => {
    const lines = [1, 2, 3].map(() => ({ quantity: '1', unitCost: '10' }));
    expect(allocateExtraCosts(lines, [{ amount: '0.02', method: 'BY_VALUE' }])).toEqual([
      '0.01',
      '0.01',
      '0.00',
    ]);
    expect(allocateExtraCosts(lines, [{ amount: '0.01', method: 'BY_UNIT' }])).toEqual([
      '0.01',
      '0.00',
      '0.00',
    ]);
  });

  it('el empate se resuelve por posición con cualquier cantidad de líneas', () => {
    for (const count of [2, 4, 5, 8]) {
      const lines = Array.from({ length: count }, () => ({ quantity: '1', unitCost: '10' }));
      for (let cents = 1; cents < count; cents++) {
        const shares = allocateExtraCosts(lines, [
          { amount: (cents / 100).toFixed(2), method: 'BY_VALUE' },
        ]);
        expect(shares, `${count} líneas, ${cents} centavos`).toEqual(
          Array.from({ length: count }, (_, i) => (i < cents ? '0.01' : '0.00')),
        );
      }
    }
  });

  it('sin líneas no hay entre quién repartir, aunque no haya costos adicionales', () => {
    expect(() => allocateExtraCosts([], [])).toThrow('No hay líneas');
  });

  it('el promedio arranca en el costo de la entrada con saldo negativo o sin promedio previo', () => {
    expect(weightedAverageCost({ stock: '-2', average: '8' }, '5', '10')).toBe('10.0000');
    expect(weightedAverageCost({ stock: '5', average: null }, '5', '10')).toBe('10.0000');
    expect(weightedAverageCost({ stock: '5', average: '8' }, '5', '10')).toBe('9.0000');
  });
});
