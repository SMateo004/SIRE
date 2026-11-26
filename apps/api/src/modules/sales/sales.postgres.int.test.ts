// PENDIENTE DE EJECUTAR. Escrito sin Docker (la sesión A lo usaba, 2026-11-17): compila con el
// resto de la API, pero no se corrió nunca. La primera corrida será en CI o en una sesión con Docker.
// Ver docs/informes/ventas.md, "Qué no se pudo verificar".
import {
  appUser,
  branch,
  category,
  createDatabase,
  type DatabaseConnection,
  marginPolicy,
  organization,
  organizationSetting,
  product,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import type { PermissionKey } from '@sisrep/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// audit_event solo se escribe desde infra/audit (ADR-021); aquí solo se lee, con SQL.
async function auditOf(entityId: string) {
  const client = await db.connect('app_owner');
  try {
    const { rows } = await client.query<{
      action: string;
      reason: string | null;
      approver_user_id: string | null;
    }>(
      'select action, reason, approver_user_id from audit_event where entity_id = $1 order by created_at',
      [entityId],
    );
    return rows;
  } finally {
    await client.end();
  }
}
import type { SaleProduct, StockLine, StockMovementRequest } from './internal/domain/index.js';
import type { CatalogPort, InventoryPort, SalesActor, SalesUnitOfWork } from './internal/ports.js';
import { postgresPorts } from './internal/postgres/postgres-ports.js';
import { QuotesService } from './internal/quotes.service.js';
import { SalesService } from './internal/sales.service.js';

let db: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
const ids = {
  org: '',
  branch: '',
  seller: '',
  admin: '',
  category: '',
  productA: '',
  productB: '',
};
const LOCATION = '0193b000-0000-7000-8000-0000000000c1';

// El inventario y el precio aprobado todavía no existen: dobles mínimos, con la misma interfaz.
const stock = new Map<string, StockLine>();
const movements: StockMovementRequest[] = [];
const catalog: CatalogPort = {
  productsForSale: (_org, productIds) =>
    Promise.resolve(
      productIds.map((id): SaleProduct => ({
        id,
        sku: id === ids.productA ? 'A-1' : 'B-1',
        name: id === ids.productA ? 'Filtro de aceite' : 'Pastilla de freno',
        categoryId: id === ids.productA ? ids.category : null,
        status: 'ACTIVE',
        priceStatus: 'SELLABLE',
        price: id === ids.productA ? '100' : '50',
      })),
    ),
};
const inventory: InventoryPort = {
  stockForSale: (_org, _branch, productIds) =>
    Promise.resolve(productIds.flatMap((id) => (stock.has(id) ? [stock.get(id)!] : []))),
  locationOf: (_org, _branch, productId) =>
    Promise.resolve(stock.get(productId)?.locationId ?? null),
  record: (_org, _branch, list) => {
    for (const movement of list) {
      movements.push(movement);
      const line = stock.get(movement.productId);
      if (line) line.available += movement.quantity;
    }
    return Promise.resolve();
  },
};

const uow: SalesUnitOfWork = {
  run: (context, work) =>
    rw.db.transaction((tx) => work(postgresPorts(tx, context, { catalog, inventory }))),
};
const clock = { now: () => new Date() };
const sales = new SalesService(uow, clock);
const quotes = new QuotesService(uow, clock, sales);

function actor(userId: string, perms: PermissionKey[]): SalesActor {
  return {
    organizationId: ids.org,
    userId,
    branchId: ids.branch,
    requestId: 'int-test',
    ip: null,
    userAgent: null,
    can: (key) => Promise.resolve(perms.includes(key)),
  };
}
const SELLER: PermissionKey[] = ['venta.crear'];
const ADMIN: PermissionKey[] = [
  'venta.crear',
  'venta.bajo_margen',
  'venta.anular',
  'venta.devolver',
];

beforeAll(async () => {
  db = await startTestDatabase();
  await db.migrate();
  owner = createDatabase(db.url('app_owner'));
  rw = createDatabase(db.url('app_rw'));
  const [org] = await owner.db
    .insert(organization)
    .values({ name: 'Repuestos Prueba' })
    .returning();
  ids.org = org!.id;
  const [br] = await owner.db
    .insert(branch)
    .values({ organizationId: ids.org, code: 'CEN', name: 'Central', isCentral: true })
    .returning();
  ids.branch = br!.id;
  const users = await owner.db
    .insert(appUser)
    .values(
      ['vendedor', 'admin'].map((username) => ({
        organizationId: ids.org,
        username,
        fullName: username === 'admin' ? 'Admin Prueba' : 'Vendedor Prueba',
        passwordHash: 'sin-uso-en-este-test',
      })),
    )
    .returning();
  ids.seller = users.find((u) => u.username === 'vendedor')!.id;
  ids.admin = users.find((u) => u.username === 'admin')!.id;
  const [cat] = await owner.db
    .insert(category)
    .values({ organizationId: ids.org, name: 'Filtros' })
    .returning();
  ids.category = cat!.id;
  const products = await owner.db
    .insert(product)
    .values([
      { organizationId: ids.org, name: 'Filtro de aceite', categoryId: ids.category },
      { organizationId: ids.org, name: 'Pastilla de freno' },
    ])
    .returning();
  ids.productA = products[0]!.id;
  ids.productB = products[1]!.id;
  await owner.db.insert(marginPolicy).values([
    { organizationId: ids.org, level: 'GLOBAL', minMargin: '0.2000' },
    { organizationId: ids.org, level: 'CATEGORY', categoryId: ids.category, minMargin: '0.2500' },
  ]);
  stock.set(ids.productA, {
    productId: ids.productA,
    locationId: LOCATION,
    available: 10,
    unitCost: '40',
  });
  stock.set(ids.productB, {
    productId: ids.productB,
    locationId: LOCATION,
    available: 10,
    unitCost: '45',
  });
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await db?.container.stop();
});

describe('ventas contra PostgreSQL (PENDIENTE DE EJECUTAR)', () => {
  it('guarda la venta con su snapshot y la lee igual; la política de categoría manda', async () => {
    const { sale } = await sales.create(actor(ids.seller, SELLER), {
      lines: [{ productId: ids.productA, quantity: 2 }],
      payment: { method: 'CASH', amount: '200' },
      physicalInvoiceNumber: '001-1',
    });
    const read = await sales.get(actor(ids.seller, SELLER), sale.id);
    expect(read.sale).toMatchObject({
      number: sale.number,
      totals: { total: '200.0000' },
      physicalInvoiceNumber: '001-1',
      lines: [
        {
          unitCost: '40.0000',
          margin: '0.4400',
          minMargin: '0.2500',
          minMarginLevel: 'CATEGORY',
          quantity: 2,
        },
      ],
    });
    const audit = await auditOf(sale.id);
    expect(audit.map((a) => a.action)).toEqual(['sale.created']);
  });

  it('IVA, IT e interruptor salen de organization_setting', async () => {
    await owner.db.insert(organizationSetting).values([
      { organizationId: ids.org, key: 'sales.taxes', value: { iva: '0.13', it: '0.03' } },
      { organizationId: ids.org, key: 'sales.below_margin_requires_authorization', value: true },
    ]);
    await expect(
      sales.create(actor(ids.seller, SELLER), {
        lines: [{ productId: ids.productB, quantity: 1 }],
        payment: { method: 'CASH', amount: '50' },
      }),
    ).rejects.toMatchObject({ code: 'BELOW_MARGIN_AUTHORIZATION_REQUIRED' });
    const { sale } = await sales.create(actor(ids.admin, ADMIN), {
      lines: [{ productId: ids.productB, quantity: 1 }],
      payment: { method: 'CASH', amount: '50' },
      belowMarginAuthorization: { reason: 'liquidación' },
    });
    const audit = await auditOf(sale.id);
    expect(audit.find((a) => a.action === 'sale.below_margin_authorized')).toMatchObject({
      reason: 'liquidación',
      approver_user_id: ids.admin,
    });
  });

  it('anular una vez; la base también rechaza la segunda anulación y el borrado', async () => {
    const { sale } = await sales.create(actor(ids.admin, ADMIN), {
      lines: [{ productId: ids.productA, quantity: 1 }],
      payment: { method: 'CASH', amount: '100' },
      belowMarginAuthorization: { reason: 'no hace falta' },
    });
    await sales.void(actor(ids.admin, ADMIN), sale.id, { reason: 'error' });
    await expect(
      sales.void(actor(ids.admin, ADMIN), sale.id, { reason: 'otra' }),
    ).rejects.toMatchObject({
      code: 'SALE_ALREADY_VOIDED',
    });
    const client = await db.connect('app_rw');
    try {
      await expect(
        client.query('update sale set void_reason = $1 where id = $2', ['x', sale.id]),
      ).rejects.toThrow();
      await expect(client.query('delete from sale where id = $1', [sale.id])).rejects.toThrow();
      await expect(
        client.query('update sale_item set quantity = 9 where sale_id = $1', [sale.id]),
      ).rejects.toThrow();
      await expect(
        client.query('update sale_payment set amount = 1 where sale_id = $1', [sale.id]),
      ).rejects.toThrow();
    } finally {
      await client.end();
    }
  });

  it('devolución parcial y cotización convertida una sola vez', async () => {
    const { sale } = await sales.create(actor(ids.admin, ADMIN), {
      lines: [{ productId: ids.productA, quantity: 3 }],
      payment: { method: 'CASH', amount: '300' },
    });
    const detail = await sales.return(actor(ids.admin, ADMIN), sale.id, {
      items: [{ saleItemId: sale.lines[0]!.id, quantity: 1 }],
      reason: 'no le sirvió',
      branchId: ids.branch,
      locationId: LOCATION,
    });
    expect(detail.returns).toEqual([expect.objectContaining({ refundTotal: '100.0000' })]);

    const quote = await quotes.create(actor(ids.seller, SELLER), {
      lines: [{ productId: ids.productA, quantity: 1 }],
    });
    expect((await quotes.list(actor(ids.seller, SELLER), { limit: 5 }))[0]?.id).toBe(quote.id);
    expect(await quotes.print(actor(ids.seller, SELLER), quote.id)).toContain('Repuestos Prueba');
    await quotes.convert(actor(ids.seller, SELLER), quote.id, {
      payment: { method: 'QR', amount: '100' },
    });
    await expect(
      quotes.convert(actor(ids.seller, SELLER), quote.id, {
        payment: { method: 'QR', amount: '100' },
      }),
    ).rejects.toMatchObject({ code: 'QUOTE_NOT_OPEN' });
  });
});
