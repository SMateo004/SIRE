// H1: anular o devolver una venta con los mismos productos que otra transacción, en otro orden, espera
// en vez de bloquearse en cruz (40P01). El entrelazado se fuerza en testing/lock-race.ts. Sin los
// cerrojos en orden (mutaciones A-M23 y A-M24) este test tiene que fallar. Necesita Docker: pendiente
// de CI.
import { randomUUID } from 'node:crypto';
import {
  appUser,
  branch,
  createDatabase,
  type DatabaseConnection,
  location,
  organization,
  product,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crossLockRace, ordered } from '../../testing/lock-race.js';
import { StockService } from '../inventory/index.js';
import type { MovementReference } from './internal/ports.js';
import { postgresInventory } from './internal/postgres/inventory-catalog.js';

let tdb: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
let stock: StockService;
const ids = { org: '', branch: '', user: '', a: '', b: '', zone: '' };

function record(kind: MovementReference['kind'], productIds: string[], documentId: string) {
  return rw.db.transaction((tx) =>
    postgresInventory(tx, stock).record(
      ids.org,
      ids.branch,
      productIds.map((productId) => ({
        type: kind,
        productId,
        locationId: ids.zone,
        // El dominio planea la salida de una venta en negativo (domain/sale.ts); anular y devolver, en
        // positivo.
        quantity: kind === 'SALE' ? -1 : 1,
        unitCost: '10.0000',
      })),
      { kind, documentId, reason: 'Prueba de cerrojos', userId: ids.user },
    ),
  );
}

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
      username: 'vendedor',
      fullName: 'Vendedor',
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
  stock = new StockService(rw.db);
  for (const productId of [ids.a, ids.b]) {
    await rw.db.transaction((tx) =>
      stock.recordMovement(tx, {
        organizationId: ids.org,
        branchId: ids.branch,
        productId,
        type: 'PURCHASE_ENTRY',
        quantity: '10',
        unitCost: '10.0000',
        location: 'Z-01',
        reason: 'Stock de prueba',
        userId: ids.user,
      }),
    );
  }
  const [zone] = await owner.db
    .select({ id: location.id })
    .from(location)
    .where(and(eq(location.branchId, ids.branch), eq(location.code, 'Z-01')));
  ids.zone = zone!.id;
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await tdb?.container.stop();
});

describe('anular y devolver: cerrojos de costo en orden de producto', () => {
  it('anular una venta con líneas [B, A] no se bloquea en cruz', async () => {
    const sale = randomUUID();
    await record('SALE', [ids.b, ids.a], sale);
    const { otherError } = await crossLockRace(rw, ids.branch, ids.a, ids.b, () =>
      record('SALE_VOID', [ids.b, ids.a], sale),
    );
    expect(otherError).toBeNull();
  });

  it('devolver una venta con líneas [B, A] no se bloquea en cruz', async () => {
    const sale = randomUUID();
    await record('SALE', [ids.b, ids.a], sale);
    const { otherError } = await crossLockRace(rw, ids.branch, ids.a, ids.b, () =>
      record('SALE_RETURN', [ids.b, ids.a], sale),
    );
    expect(otherError).toBeNull();
  });
});
