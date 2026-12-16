import { describe, expect, it, vi } from 'vitest';
import type { Transaction } from '@sisrep/db';
import { fakeTx } from '../../testing/fake-tx.js';
import type { StockService } from '../inventory/index.js';
import type { MovementReference } from './internal/ports.js';
import { postgresInventory } from './internal/postgres/inventory-catalog.js';

// H1: anular o devolver una venta toma los cerrojos de costo de todos sus productos, en orden, antes
// del primer movimiento. La venta ya los toma en orden al leer el stock (stockForSale).
const A = '0193a000-0000-7000-8000-00000000000a';
const B = '0193a000-0000-7000-8000-00000000000b';
const reference = (kind: MovementReference['kind']): MovementReference => ({
  kind,
  documentId: 'sale-1',
  reason: 'motivo',
  userId: 'u',
});

function setUp(results: unknown[][]) {
  const calls: string[] = [];
  const stock = {
    lockProducts: vi.fn((_tx: unknown, _org: string, _branch: string, ids: string[]) => {
      calls.push(`lock:${[...ids].sort().join(',')}`);
      return Promise.resolve();
    }),
    cancelMovement: vi.fn((_tx: unknown, _org: string, id: string) => {
      calls.push(`cancel:${id}`);
      return Promise.resolve();
    }),
    recordMovement: vi.fn((_tx: unknown, input: { productId: string }) => {
      calls.push(`move:${input.productId}`);
      return Promise.resolve();
    }),
  };
  const port = postgresInventory(
    fakeTx(results) as unknown as Transaction,
    stock as unknown as StockService,
  );
  return { calls, port };
}

describe('anular y devolver: cerrojos de costo', () => {
  it('anular: los de todos los productos de la venta, antes de la primera anulación', async () => {
    // Las salidas que devuelve la base, una por producto, en el orden de las líneas (B, A).
    const { calls, port } = setUp([[{ id: `exit-${B}` }], [{ id: `exit-${A}` }]]);
    await port.record(
      'o',
      'br',
      [
        { type: 'SALE_VOID', productId: B, locationId: 'l', quantity: 1, unitCost: '1' },
        { type: 'SALE_VOID', productId: A, locationId: 'l', quantity: 1, unitCost: '1' },
      ],
      reference('SALE_VOID'),
    );
    expect(calls).toEqual([`lock:${A},${B}`, `cancel:exit-${B}`, `cancel:exit-${A}`]);
  });

  it('devolver: los de todos los productos devueltos, antes del primer movimiento', async () => {
    const { calls, port } = setUp([[{ code: 'Z-1' }], [{ code: 'Z-1' }]]);
    await port.record(
      'o',
      'br',
      [
        { type: 'SALE_RETURN', productId: B, locationId: 'l', quantity: 1, unitCost: '1' },
        { type: 'SALE_RETURN', productId: A, locationId: 'l', quantity: 1, unitCost: '1' },
      ],
      reference('SALE_RETURN'),
    );
    expect(calls).toEqual([`lock:${A},${B}`, `move:${B}`, `move:${A}`]);
  });
});
