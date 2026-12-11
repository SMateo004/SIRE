// H1: una compra con los mismos productos que otra transacción, en otro orden, espera en vez de
// bloquearse en cruz (40P01). El entrelazado se fuerza en testing/lock-race.ts. Sin los cerrojos en
// orden (mutaciones A-M22 y A-M24) este test tiene que fallar. Necesita Docker: pendiente de CI.
import {
  appUser,
  branch,
  createDatabase,
  type DatabaseConnection,
  organization,
  product,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crossLockRace, ordered } from '../../testing/lock-race.js';
import type { PermissionService } from '../access/index.js';
import type { PriceChangeService } from '../catalog/index.js';
import { StockService } from '../inventory/index.js';
import { PurchaseService } from './internal/purchase.service.js';

let tdb: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
let service: PurchaseService;
const ids = { org: '', branch: '', user: '', a: '', b: '' };

const buy = (productIds: string[]) =>
  service.create(
    { account: { id: ids.user, organizationId: ids.org } },
    {
      branchId: ids.branch,
      extraCosts: [],
      items: productIds.map((productId) => ({
        productId,
        quantity: '1',
        unitCost: '10.0000',
        location: 'Z-01',
      })),
    },
  );

beforeAll(async () => {
  tdb = await startTestDatabase();
  await tdb.migrate();
  owner = createDatabase(tdb.url('app_owner'));
  rw = createDatabase(tdb.url('app_rw'), { max: 4 });
  const [org] = await owner.db.insert(organization).values({ name: 'Cerrojos' }).returning();
  ids.org = org!.id;
  const [br] = await owner.db
    .insert(branch)
    .values({ organizationId: ids.org, code: 'CEN', name: 'Central', isCentral: true })
    .returning();
  ids.branch = br!.id;
  const [user] = await owner.db
    .insert(appUser)
    .values({
      organizationId: ids.org,
      username: 'compras',
      fullName: 'Compras',
      passwordHash: 'sin-uso-en-este-test',
    })
    .returning();
  ids.user = user!.id;
  const made = await owner.db
    .insert(product)
    .values([
      { organizationId: ids.org, name: 'Producto 1' },
      { organizationId: ids.org, name: 'Producto 2' },
    ])
    .returning({ id: product.id });
  [ids.a, ids.b] = ordered(made[0]!.id, made[1]!.id);

  const permissions = {
    has: () => Promise.resolve(true),
    requireInBranch: () => Promise.resolve(),
  };
  const audit = { record: () => Promise.resolve() };
  service = new PurchaseService(
    rw.db,
    new StockService(rw.db),
    permissions as unknown as PermissionService,
    audit,
    { costWarnings: () => Promise.resolve([]) } as unknown as PriceChangeService,
  );
  vi.spyOn(service, 'get').mockResolvedValue({} as Awaited<ReturnType<PurchaseService['get']>>);
  // Una compra previa deja las filas de product_cost y la zona de los dos productos.
  await buy([ids.a, ids.b]);
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await tdb?.container.stop();
});

describe('compra: cerrojos de costo en orden de producto', () => {
  it('con líneas [B, A] espera a quien tiene A y no se bloquea en cruz', async () => {
    const { otherError } = await crossLockRace(rw, ids.branch, ids.a, ids.b, () =>
      buy([ids.b, ids.a]),
    );
    expect(otherError).toBeNull();
    const { rows } = await owner.pool.query<{ n: string }>(
      `select count(*)::text as n from stock_movement where type = 'PURCHASE_ENTRY'`,
    );
    expect(rows[0]?.n).toBe('4');
  });
});
