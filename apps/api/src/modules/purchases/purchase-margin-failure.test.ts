import type { Database } from '@sisrep/db';
import { describe, expect, it, vi } from 'vitest';
import { fakeTx } from '../../testing/fake-tx.js';
import type { PermissionService } from '../access/index.js';
import type { PriceChangeService } from '../catalog/index.js';
import type { StockService } from '../inventory/index.js';
import { PurchaseService } from './internal/purchase.service.js';

// El aviso de margen se calcula con la compra ya confirmada: si falla, la respuesta sigue siendo la
// compra registrada (un error haría creer que no entró y repetirla).
describe('compra: el aviso de margen nunca la tumba', () => {
  it('si la revisión falla, responde la compra sin el campo', async () => {
    const stock = {
      lockProducts: () => Promise.resolve(),
      recordMovement: () =>
        Promise.resolve({ movementId: 'm', locationId: 'loc', averageCost: '10.0000' }),
    };
    const db = { transaction: (work: (tx: unknown) => unknown) => work(fakeTx([[{ id: 'p-1' }]])) };
    const permissions = {
      has: () => Promise.resolve(true),
      requireInBranch: () => Promise.resolve(),
    };
    const prices = { costWarnings: vi.fn(() => Promise.reject(new Error('sin base'))) };
    const service = new PurchaseService(
      db as unknown as Database,
      stock as unknown as StockService,
      permissions as unknown as PermissionService,
      { record: () => Promise.resolve() },
      prices as unknown as PriceChangeService,
    );
    const registered = { id: 'p-1' } as Awaited<ReturnType<PurchaseService['get']>>;
    vi.spyOn(service, 'get').mockResolvedValue(registered);

    const result = await service.create(
      { account: { id: 'u', organizationId: 'o' } },
      {
        branchId: 'br',
        extraCosts: [],
        items: [{ productId: 'a', quantity: '1', unitCost: '10', location: 'Z-1' }],
      },
    );

    expect(prices.costWarnings).toHaveBeenCalledWith('o', 'br', new Map([['a', '10.0000']]));
    expect(result).toEqual(registered);
    expect(result).not.toHaveProperty('marginWarnings');
  });
});
