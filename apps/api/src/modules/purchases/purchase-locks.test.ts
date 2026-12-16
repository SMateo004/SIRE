import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@sisrep/db';
import { fakeTx } from '../../testing/fake-tx.js';
import type { PermissionService } from '../access/index.js';
import type { PriceChangeService } from '../catalog/index.js';
import type { StockService } from '../inventory/index.js';
import { PurchaseService } from './internal/purchase.service.js';

// H1: una compra toma todos sus cerrojos de costo, en orden, antes de su primer movimiento. Así dos
// compras con los mismos productos en distinto orden se esperan en vez de bloquearse en cruz (la
// carrera real está en inventory-purchases.int.test.ts).
const A = '0193a000-0000-7000-8000-00000000000a';
const B = '0193a000-0000-7000-8000-00000000000b';

describe('compra: cerrojos de costo', () => {
  it('los de todos sus productos, antes del primer movimiento', async () => {
    const calls: string[] = [];
    const stock = {
      lockProducts: vi.fn((_tx: unknown, _org: string, _branch: string, ids: string[]) => {
        calls.push(`lock:${[...ids].sort().join(',')}`);
        return Promise.resolve();
      }),
      recordMovement: vi.fn((_tx: unknown, input: { productId: string }) => {
        calls.push(`move:${input.productId}`);
        return Promise.resolve({ movementId: `m-${input.productId}`, locationId: 'loc' });
      }),
    };
    const db = { transaction: (work: (tx: unknown) => unknown) => work(fakeTx([[{ id: 'p-1' }]])) };
    const permissions = {
      has: () => Promise.resolve(true),
      requireInBranch: () => Promise.resolve(),
    };
    const audit = { record: () => Promise.resolve() };
    const service = new PurchaseService(
      db as unknown as Database,
      stock as unknown as StockService,
      permissions as unknown as PermissionService,
      audit,
      { costWarnings: () => Promise.resolve([]) } as unknown as PriceChangeService,
    );
    vi.spyOn(service, 'get').mockResolvedValue({} as Awaited<ReturnType<PurchaseService['get']>>);

    await service.create(
      { account: { id: 'u', organizationId: 'o' } },
      {
        branchId: 'br',
        extraCosts: [],
        items: [
          { productId: B, quantity: '1', unitCost: '10', location: 'Z-1' },
          { productId: A, quantity: '1', unitCost: '10', location: 'Z-1' },
        ],
      },
    );

    // Las líneas conservan su orden; los cerrojos, todos antes.
    expect(calls).toEqual([`lock:${A},${B}`, `move:${B}`, `move:${A}`]);
  });
});
