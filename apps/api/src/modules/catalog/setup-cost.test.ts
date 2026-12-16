// Alta guiada: costo unitario = compra + prorrateo (flete, aduana y otros ÷ cantidad), con el mismo
// prorrateo de las compras (packages/shared/costing.ts). Valores calculados aparte con decimal.js.
import { allocateExtraCosts, realUnitCosts } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { setupUnitCost } from './internal/setup-cost.js';

const cost = (purchaseCost: string, quantity: string, freight = '0', customs = '0', other = '0') =>
  setupUnitCost({ purchaseCost, quantity, freight, customs, other });

describe('costo unitario del alta guiada', () => {
  it('compra + (flete + aduana) ÷ cantidad, con el desglose', () => {
    expect(cost('38.5', '10', '10', '12.5')).toEqual({
      purchaseCost: '38.5000',
      quantity: '10',
      extras: { freight: '10.00', customs: '12.50', other: '0.00', total: '22.50' },
      allocatedPerUnit: '2.2500',
      unitCost: '40.7500',
    });
  });

  it('los tres costos de ingreso suman; sin ninguno, el costo es la compra', () => {
    expect(cost('100', '4', '3', '2', '1').unitCost).toBe('101.5000');
    expect(cost('100', '4', '3', '2', '1').extras.total).toBe('6.00');
    expect(cost('100', '4')).toMatchObject({
      unitCost: '100.0000',
      allocatedPerUnit: '0.0000',
      extras: { total: '0.00' },
    });
  });

  it('con decimales: 4 decimales, mitad hacia arriba', () => {
    // (3 × 10,3333 + 1) ÷ 3 = 10,66663333…
    expect(cost('10.3333', '3', '1')).toMatchObject({
      unitCost: '10.6666',
      allocatedPerUnit: '0.3333',
    });
    // (7 × 12,345 + 0,05 + 0,05) ÷ 7 = 12,35928571…
    expect(cost('12.345', '7', '0.05', '0.05')).toMatchObject({
      unitCost: '12.3593',
      allocatedPerUnit: '0.0143',
    });
    // (3 × 0,0001 + 0,01) ÷ 3 = 0,00343333…
    expect(cost('0.0001', '3', '0.01').unitCost).toBe('0.0034');
  });

  it('es el mismo costo real que daría una compra de un solo ítem', () => {
    for (const [unit, quantity, freight, customs] of [
      ['38.5', '10', '10', '12.5'],
      ['10.3333', '3', '1', '0'],
      ['999.9999', '13', '123.45', '67.89'],
    ] as const) {
      const lines = [{ quantity, unitCost: unit }];
      const allocated = allocateExtraCosts(lines, [
        { amount: freight, method: 'BY_VALUE' },
        { amount: customs, method: 'BY_UNIT' },
      ]);
      expect(cost(unit, quantity, freight, customs).unitCost).toBe(
        realUnitCosts(lines, allocated)[0],
      );
    }
  });
});
