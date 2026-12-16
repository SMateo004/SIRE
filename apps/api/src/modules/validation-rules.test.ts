import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { revertBody } from './catalog-import/internal/import.controller.js';
import { adjustmentBody, relocationBody } from './inventory/internal/schemas.js';
import { purchaseBody } from './purchases/internal/schemas.js';
import { returnSaleBody, voidSaleBody } from './sales/internal/schemas.js';

// Reglas comunes del 2026-12-03 (PLAN.md §1): costo unitario mayor que 0, ubicación de hasta 60
// caracteres y motivo de 3 letras o más, iguales en todos los endpoints que los reciben.

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

const purchase = (item: Record<string, string>) => ({
  branchId: randomUUID(),
  items: [{ productId: randomUUID(), quantity: '2', unitCost: '10', ...item }],
});

describe('reglas comunes de validación', () => {
  it('la compra rechaza costo 0 y una ubicación de más de 60', () => {
    expect(ok(purchaseBody, purchase({}))).toBe(true);
    for (const unitCost of ['0', '0.0', '0.0000']) {
      expect(ok(purchaseBody, purchase({ unitCost })), unitCost).toBe(false);
    }
    expect(ok(purchaseBody, purchase({ location: 'A'.repeat(60) }))).toBe(true);
    expect(ok(purchaseBody, purchase({ location: 'A'.repeat(61) }))).toBe(false);
  });

  it('el ajuste rechaza costo 0', () => {
    const body = {
      productId: randomUUID(),
      branchId: randomUUID(),
      quantity: '3',
      reason: 'Conteo',
    };
    expect(ok(adjustmentBody, { ...body, unitCost: '12.5' })).toBe(true);
    expect(ok(adjustmentBody, { ...body, unitCost: '0' })).toBe(false);
  });

  it('anular, devolver, revertir y reubicar piden un motivo de 3 letras o más', () => {
    const bodies: [
      string,
      { safeParse: (v: unknown) => { success: boolean } },
      (r: string) => unknown,
    ][] = [
      ['anular', voidSaleBody, (reason) => ({ reason })],
      [
        'devolver',
        returnSaleBody,
        (reason) => ({
          items: [{ saleItemId: randomUUID(), quantity: 1 }],
          reason,
          branchId: randomUUID(),
          locationId: randomUUID(),
          refundMethod: 'CASH',
        }),
      ],
      ['revertir', revertBody, (reason) => ({ reason })],
      [
        'reubicar',
        relocationBody,
        (reason) => ({ productId: randomUUID(), branchId: randomUUID(), location: 'B-1', reason }),
      ],
    ];
    for (const [name, schema, body] of bodies) {
      expect(ok(schema, body('ab')), name).toBe(false);
      expect(ok(schema, body('  ab  ')), name).toBe(false);
      expect(ok(schema, body('abc')), name).toBe(true);
    }
  });
});
