// Compra y venta simultáneas del mismo producto en la misma sucursal, contra PostgreSQL. La carrera se
// fuerza: la venta lee el stock y el costo, y en ese momento entra una compra a otro costo desde otra
// conexión. Con el cerrojo de costo que toma ventas al leer (inventory-catalog.ts), la compra espera
// y el costo congelado en la línea es el mismo con que el kardex valora la salida. Sin el cerrojo
// (mutación B-M18), la compra cambia el promedio entre la lectura y la salida, y los dos no coinciden.
import {
  appUser,
  branch,
  createDatabase,
  type DatabaseConnection,
  marginPolicy,
  organization,
  product,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockService } from '../inventory/index.js';
import type { InventoryPort, SalesActor, SalesUnitOfWork } from './internal/ports.js';
import { postgresCatalog, postgresInventory } from './internal/postgres/inventory-catalog.js';
import { postgresPorts } from './internal/postgres/postgres-ports.js';
import { SalesService } from './internal/sales.service.js';

let tdb: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
let stockService: StockService;
const ids = { org: '', branch: '', user: '', product: '' };

async function q<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await owner.pool.query(text, values)).rows as T[];
}

function purchase(quantity: string, unitCost: string) {
  return rw.db.transaction((tx) =>
    stockService.recordMovement(tx, {
      organizationId: ids.org,
      branchId: ids.branch,
      productId: ids.product,
      type: 'PURCHASE_ENTRY',
      quantity,
      unitCost,
      location: 'Z-01',
      reason: 'Compra de prueba',
      userId: ids.user,
    }),
  );
}

/** Espera a que la compra termine o quede esperando un cerrojo; lo que pase primero. */
async function settledOrBlocked(pending: Promise<unknown>): Promise<'committed' | 'blocked'> {
  let done = false;
  void pending.then(
    () => (done = true),
    () => (done = true),
  );
  for (let i = 0; i < 200; i++) {
    if (done) return 'committed';
    // Con el mismo rol que la compra (app_rw): PostgreSQL oculta la espera de las sesiones de otro
    // rol a quien no es superusuario.
    const { rows } = await rw.pool.query<{ waiting: string }>(
      `select count(*)::text as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    );
    const [row] = rows;
    if (row && row.waiting !== '0') return 'blocked';
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('La compra no terminó ni quedó bloqueada en 10 s');
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  await tdb.migrate();
  owner = createDatabase(tdb.url('app_owner'));
  rw = createDatabase(tdb.url('app_rw'), { max: 4 });
  const [org] = await owner.db.insert(organization).values({ name: 'Carrera' }).returning();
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
  const [prod] = await owner.db
    .insert(product)
    .values({ organizationId: ids.org, name: 'Producto disputado' })
    .returning();
  ids.product = prod!.id;
  await owner.db
    .insert(marginPolicy)
    .values({ organizationId: ids.org, level: 'GLOBAL', minMargin: '0.0000' });
  stockService = new StockService(rw.db);
  await purchase('10', '40.0000');
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await tdb?.container.stop();
});

describe('compra y venta simultáneas del mismo producto', () => {
  it('el costo congelado en la venta es el mismo con que el kardex valora la salida', async () => {
    // Lo que pasó en la carrera, escrito desde dentro de la transacción de la venta.
    const seen: { race: 'committed' | 'blocked' | null; purchase: Promise<unknown> | null } = {
      race: null,
      purchase: null,
    };

    const uow: SalesUnitOfWork = {
      run: (context, work) =>
        rw.db.transaction((tx) => {
          const real = postgresInventory(tx, stockService);
          // Justo después de leer stock y costo, entra la compra a 100 Bs desde otra conexión.
          const inventory: InventoryPort = {
            ...real,
            async stockForSale(...args) {
              const lines = await real.stockForSale(...args);
              seen.purchase = purchase('10', '100.0000');
              seen.race = await settledOrBlocked(seen.purchase);
              return lines;
            },
          };
          return work(
            postgresPorts(tx, context, {
              catalog: {
                productsForSale: async (organizationId, productIds) =>
                  (await postgresCatalog(tx).productsForSale(organizationId, productIds)).map(
                    (p) => ({ ...p, priceStatus: 'SELLABLE' as const, price: '150' }),
                  ),
              },
              inventory,
            }),
          );
        }),
    };
    const actor: SalesActor = {
      organizationId: ids.org,
      userId: ids.user,
      branchId: ids.branch,
      requestId: 'carrera',
      ip: null,
      userAgent: null,
      can: (key) => Promise.resolve(key === 'venta.crear'),
    };

    const { sale } = await new SalesService(uow, { now: () => new Date() }).create(actor, {
      lines: [{ productId: ids.product, quantity: 1 }],
      payment: { method: 'CASH', amount: '150' },
    });
    await seen.purchase;

    const [exit] = await q<{ unit_cost: string }>(
      `select unit_cost::text from stock_movement
        where reference_type = 'sale' and reference_id = $1 and type = 'SALE_EXIT'`,
      [sale.id],
    );
    const [item] = await q<{ unit_cost_snapshot: string }>(
      'select unit_cost_snapshot::text from sale_item where sale_id = $1',
      [sale.id],
    );
    // El costo congelado y el de la salida del kardex son el mismo: 40, el promedio antes de la compra.
    expect(Number(item!.unit_cost_snapshot)).toBe(Number(exit!.unit_cost));
    expect(Number(item!.unit_cost_snapshot)).toBe(40);
    // Porque la compra quedó esperando el cerrojo que tomó la venta.
    expect(seen.race).toBe('blocked');
    // La compra entró después: (9 × 40 + 10 × 100) / 19 = 71,5789…
    const [cost] = await q<{ average_cost: string }>(
      'select average_cost::text from product_cost where product_id = $1 and branch_id = $2',
      [ids.product, ids.branch],
    );
    expect(cost!.average_cost).toBe('71.578900');
  });
});
