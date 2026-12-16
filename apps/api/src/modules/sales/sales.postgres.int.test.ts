// Ventas contra PostgreSQL con el kardex real (StockService del módulo de inventario). El stock se
// siembra con compras por el kardex, nunca escribiendo saldos. El único doble es el precio aprobado:
// F13 todavía no existe, y el catálogo real devuelve el precio en nulo.
import {
  appUser,
  branch,
  category,
  createDatabase,
  type DatabaseConnection,
  location,
  marginPolicy,
  organization,
  organizationSetting,
  taxRule,
  product,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import type { PermissionKey } from '@sisrep/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockService } from '../inventory/index.js';
import type { SalesActor } from './internal/ports.js';
import {
  type CatalogFactory,
  postgresCatalog,
  postgresInventory,
} from './internal/postgres/inventory-catalog.js';
import { PostgresSalesUnitOfWork } from './internal/postgres/postgres-ports.js';
import { QuotesService } from './internal/quotes.service.js';
import { SalesService } from './internal/sales.service.js';

let tdb: TestDatabase;
let rw: DatabaseConnection;
let owner: DatabaseConnection;
let stockService: StockService;
let sales: SalesService;
let quotes: QuotesService;

const ids = {
  org: '',
  central: '',
  north: '',
  seller: '',
  admin: '',
  category: '',
  filter: '',
  pads: '',
  lastOne: '',
  northZone: '',
};
const prices = new Map<string, string>();

// Precio aprobado de prueba sobre los productos reales de la base.
const pricedCatalog: CatalogFactory = (tx) => ({
  async productsForSale(organizationId, productIds) {
    const products = await postgresCatalog(tx).productsForSale(organizationId, productIds);
    return products.map((p) => ({
      ...p,
      priceStatus: 'SELLABLE' as const,
      price: prices.get(p.id) ?? null,
    }));
  },
});

const SELLER: PermissionKey[] = ['venta.crear'];
const ADMIN: PermissionKey[] = [
  'venta.crear',
  'venta.descuento',
  'venta.bajo_margen',
  'venta.anular',
  'venta.devolver',
];

function actor(userId: string, perms: PermissionKey[], otherBranches: string[] = []): SalesActor {
  return {
    organizationId: ids.org,
    userId,
    branchId: ids.central,
    requestId: 'int-test',
    ip: null,
    userAgent: null,
    can: (key, branchId = ids.central) =>
      Promise.resolve(
        (branchId === ids.central || otherBranches.includes(branchId)) && perms.includes(key),
      ),
  };
}
const seller = () => actor(ids.seller, SELLER);
const admin = () => actor(ids.admin, ADMIN, [ids.north]);

async function q<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await owner.pool.query(text, values)).rows as T[];
}

const auditOf = (entityId: string) =>
  q<{ action: string; reason: string | null; approver_user_id: string | null }>(
    'select action, reason, approver_user_id from audit_event where entity_id = $1 order by occurred_at, id',
    [entityId],
  );

const kardexOf = (productId: string, branchId = ids.central) =>
  q<{
    id: string;
    type: string;
    quantity: string;
    unit_cost: string;
    location_id: string;
    reference_type: string | null;
    reference_id: string | null;
    reverses_movement_id: string | null;
  }>(
    `select id, type, quantity::text, unit_cost::text, location_id, reference_type, reference_id,
            reverses_movement_id
       from stock_movement where product_id = $1 and branch_id = $2 order by created_at, id`,
    [productId, branchId],
  );

const available = (productId: string, branchId = ids.central) =>
  stockService.availableStock(ids.org, productId, branchId);

function purchase(productId: string, quantity: string, unitCost: string, place: string) {
  return rw.db.transaction((tx) =>
    stockService.recordMovement(tx, {
      organizationId: ids.org,
      branchId: ids.central,
      productId,
      type: 'PURCHASE_ENTRY',
      quantity,
      unitCost,
      location: place,
      reason: 'Stock de prueba',
      userId: ids.admin,
    }),
  );
}

const statusOf = (error: unknown): number | undefined => {
  const e = error as { status?: number; getStatus?: () => number };
  return e.status ?? e.getStatus?.();
};

beforeAll(async () => {
  tdb = await startTestDatabase();
  await tdb.migrate();
  owner = createDatabase(tdb.url('app_owner'));
  rw = createDatabase(tdb.url('app_rw'));

  const [org] = await owner.db
    .insert(organization)
    .values({ name: 'Repuestos Prueba' })
    .returning();
  ids.org = org!.id;
  const branches = await owner.db
    .insert(branch)
    .values([
      { organizationId: ids.org, code: 'CEN', name: 'Central', isCentral: true },
      { organizationId: ids.org, code: 'NOR', name: 'Norte' },
    ])
    .returning();
  ids.central = branches.find((b) => b.code === 'CEN')!.id;
  ids.north = branches.find((b) => b.code === 'NOR')!.id;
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
      { organizationId: ids.org, name: 'Bujía, última unidad' },
    ])
    .returning();
  [ids.filter, ids.pads, ids.lastOne] = products.map((p) => p.id) as [string, string, string];
  prices.set(ids.filter, '100');
  prices.set(ids.pads, '50');
  prices.set(ids.lastOne, '100');
  await owner.db.insert(marginPolicy).values([
    { organizationId: ids.org, level: 'GLOBAL', minMargin: '0.2000' },
    { organizationId: ids.org, level: 'CATEGORY', categoryId: ids.category, minMargin: '0.2500' },
  ]);
  const [zone] = await owner.db
    .insert(location)
    .values({ organizationId: ids.org, branchId: ids.north, code: 'Z-50' })
    .returning();
  ids.northZone = zone!.id;

  stockService = new StockService(rw.db);
  const uow = new PostgresSalesUnitOfWork(rw.db, stockService, pricedCatalog);
  const clock = { now: () => new Date() };
  sales = new SalesService(uow, clock);
  quotes = new QuotesService(uow, clock, sales);

  await purchase(ids.filter, '20', '40.0000', 'Z-01');
  await purchase(ids.pads, '10', '45.0000', 'Z-02');
  await purchase(ids.lastOne, '1', '10.0000', 'Z-03');
}, 600_000);

afterAll(async () => {
  await rw?.pool.end();
  await owner?.pool.end();
  await tdb?.container.stop();
});

describe('ventas contra PostgreSQL y el kardex real', () => {
  it('la venta sale del kardex (SALE_EXIT), congela el costo promedio y la política de categoría', async () => {
    const before = await available(ids.filter);
    const { sale } = await sales.create(seller(), {
      lines: [{ productId: ids.filter, quantity: 2 }],
      payment: { method: 'CASH', amount: '200' },
      physicalInvoiceNumber: '001-1',
    });
    expect(await available(ids.filter)).toBe(String(Number(before) - 2));
    const read = await sales.get(seller(), sale.id);
    expect(read.sale).toMatchObject({
      number: sale.number,
      totals: { total: '200.0000' },
      payment: { method: 'CASH', amount: '200.0000', change: '0.0000' },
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
    const exit = (await kardexOf(ids.filter)).at(-1)!;
    expect(exit).toMatchObject({
      type: 'SALE_EXIT',
      quantity: '-2.000',
      reference_type: 'sale',
      reference_id: sale.id,
      location_id: read.sale.lines[0]!.locationId,
    });
    expect(Number(exit.unit_cost)).toBe(40);
    expect((await auditOf(sale.id)).map((a) => a.action)).toEqual(['sale.created']);
  });

  it('IVA e IT salen de tax_rule y el interruptor de organization_setting; la autorización queda auditada', async () => {
    await owner.db.insert(taxRule).values(
      (['IVA', 'IT'] as const).map((name) => ({
        organizationId: ids.org,
        name,
        rate: name === 'IVA' ? '0.13' : '0.03',
        validFrom: new Date(0),
        reason: 'test',
      })),
    );
    await owner.db
      .insert(organizationSetting)
      .values([
        { organizationId: ids.org, key: 'sales.below_margin_requires_authorization', value: true },
      ]);
    await expect(
      sales.create(seller(), {
        lines: [{ productId: ids.pads, quantity: 1 }],
        payment: { method: 'CASH', amount: '50' },
      }),
    ).rejects.toMatchObject({ code: 'BELOW_MARGIN_AUTHORIZATION_REQUIRED' });
    const { sale } = await sales.create(admin(), {
      lines: [{ productId: ids.pads, quantity: 1 }],
      payment: { method: 'CASH', amount: '50' },
      belowMarginAuthorization: { reason: 'liquidación' },
    });
    expect(sale.authorization).toMatchObject({ method: 'SESSION', reason: 'liquidación' });
    expect(
      (await auditOf(sale.id)).find((a) => a.action === 'sale.below_margin_authorized'),
    ).toMatchObject({
      reason: 'liquidación',
      approver_user_id: ids.admin,
    });
    await owner.pool.query(
      "delete from organization_setting where key = 'sales.below_margin_requires_authorization'",
    );
  });

  it('dos ventas simultáneas de la última unidad: una se vende y la otra recibe 409', async () => {
    expect(await available(ids.lastOne)).toBe('1');
    const attempt = () =>
      sales.create(seller(), {
        lines: [{ productId: ids.lastOne, quantity: 1 }],
        payment: { method: 'CASH', amount: '100' },
      });
    const results = await Promise.allSettled([attempt(), attempt()]);
    const sold = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(sold).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(statusOf(failed[0]!.reason)).toBe(409);
    expect((failed[0]!.reason as { code?: string }).code).toBe('INSUFFICIENT_STOCK');
    expect(await available(ids.lastOne)).toBe('0');
    expect((await kardexOf(ids.lastOne)).filter((m) => m.type === 'SALE_EXIT')).toHaveLength(1);
    const [items] = await q<{ total: string }>(
      'select count(*)::text as total from sale_item where product_id = $1',
      [ids.lastOne],
    );
    expect(items?.total).toBe('1');
  });

  it('anular repone el kardex con CANCELLATION del movimiento de la venta; una sola vez', async () => {
    const before = await available(ids.filter);
    const { sale } = await sales.create(admin(), {
      lines: [{ productId: ids.filter, quantity: 3 }],
      payment: { method: 'CASH', amount: '300' },
    });
    const exit = (await kardexOf(ids.filter)).at(-1)!;
    expect(await available(ids.filter)).toBe(String(Number(before) - 3));

    await sales.void(admin(), sale.id, { reason: 'cobro duplicado' });
    expect(await available(ids.filter)).toBe(before);
    expect((await kardexOf(ids.filter)).at(-1)).toMatchObject({
      type: 'CANCELLATION',
      quantity: '3.000',
      reverses_movement_id: exit.id,
      unit_cost: exit.unit_cost,
    });
    await expect(sales.void(admin(), sale.id, { reason: 'otra vez' })).rejects.toMatchObject({
      code: 'SALE_ALREADY_VOIDED',
    });
    expect(await available(ids.filter)).toBe(before);

    // La base también lo impide: segunda barrera.
    const client = await tdb.connect('app_rw');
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

  it('devolución parcial a otra sucursal y ubicación, al costo congelado; no más de lo vendido', async () => {
    const { sale } = await sales.create(admin(), {
      lines: [{ productId: ids.filter, quantity: 3, discount: '6' }],
      payment: { method: 'CASH', amount: '294' },
    });
    const itemId = sale.lines[0]!.id;
    expect(await available(ids.filter, ids.north)).toBe('0');

    const first = await sales.return(admin(), sale.id, {
      items: [{ saleItemId: itemId, quantity: 1 }],
      reason: 'no le sirvió',
      branchId: ids.north,
      locationId: ids.northZone,
      refundMethod: 'CASH',
    });
    // neto 294, una de tres: 98,0000
    expect(first.returns).toEqual([
      expect.objectContaining({
        branchId: ids.north,
        locationId: ids.northZone,
        refundTotal: '98.0000',
      }),
    ]);
    expect(await available(ids.filter, ids.north)).toBe('1');
    expect((await kardexOf(ids.filter, ids.north)).at(-1)).toMatchObject({
      type: 'RETURN',
      quantity: '1.000',
      location_id: ids.northZone,
      reference_type: 'sale_return',
      reference_id: first.returns[0]!.id,
    });
    expect(Number((await kardexOf(ids.filter, ids.north)).at(-1)!.unit_cost)).toBe(40);

    // En la central, la ubicación tiene que ser la del producto (ADR-016).
    await expect(
      sales.return(admin(), sale.id, {
        items: [{ saleItemId: itemId, quantity: 1 }],
        reason: 'x',
        branchId: ids.central,
        locationId: ids.northZone,
        refundMethod: 'CASH',
      }),
    ).rejects.toMatchObject({ code: 'RETURN_LOCATION_MISMATCH' });

    const rest = await sales.return(admin(), sale.id, {
      items: [{ saleItemId: itemId, quantity: 2 }],
      reason: 'el resto',
      branchId: ids.central,
      locationId: sale.lines[0]!.locationId,
      refundMethod: 'CASH',
    });
    expect(rest.returns.map((r) => r.refundTotal)).toEqual(['98.0000', '196.0000']);
    await expect(
      sales.return(admin(), sale.id, {
        items: [{ saleItemId: itemId, quantity: 1 }],
        reason: 'de más',
        branchId: ids.central,
        locationId: sale.lines[0]!.locationId,
        refundMethod: 'CASH',
      }),
    ).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_SOLD' });
  });

  it('cotización: lista, imprime y se convierte una sola vez, moviendo el kardex', async () => {
    const quote = await quotes.create(seller(), {
      lines: [{ productId: ids.filter, quantity: 1 }],
    });
    expect((await quotes.list(seller(), { limit: 5 }))[0]?.id).toBe(quote.id);
    expect(await quotes.print(seller(), quote.id)).toContain('Repuestos Prueba');
    const before = await available(ids.filter);
    await quotes.convert(seller(), quote.id, { payment: { method: 'QR', amount: '100' } });
    expect(await available(ids.filter)).toBe(String(Number(before) - 1));
    await expect(
      quotes.convert(seller(), quote.id, { payment: { method: 'QR', amount: '100' } }),
    ).rejects.toMatchObject({ code: 'QUOTE_NOT_OPEN' });
  });

  it('una cotización del vendedor convertida por el admin queda a nombre del vendedor (PD-12) y se encuentra por su número', async () => {
    const quote = await quotes.create(seller(), {
      lines: [{ productId: ids.filter, quantity: 1 }],
    });
    const { sale } = await quotes.convert(admin(), quote.id, {
      payment: { method: 'CASH', amount: '100' },
    });
    const [row] = (
      await owner.pool.query<{ seller_user_id: string; session_user_id: string }>(
        'select seller_user_id, session_user_id from sale where id = $1',
        [sale.id],
      )
    ).rows;
    expect(row).toEqual({ seller_user_id: seller().userId, session_user_id: admin().userId });
    expect((await sales.getByNumber(seller(), sale.number)).sale.id).toBe(sale.id);
    // El número es único en la base, pero la búsqueda filtra por organización.
    await expect(
      sales.getByNumber(
        { ...seller(), organizationId: '0193a000-0000-7000-8000-00000000ffff' },
        sale.number,
      ),
    ).rejects.toMatchObject({ code: 'SALE_NOT_FOUND' });
  });

  it('sin precio aprobado (F13) el producto no se vende: 409, no 503', async () => {
    const real = new SalesService(
      new PostgresSalesUnitOfWork(rw.db, stockService, postgresCatalog),
      { now: () => new Date() },
    );
    const error = await real
      .create(seller(), {
        lines: [{ productId: ids.filter, quantity: 1 }],
        payment: { method: 'CASH', amount: '100' },
      })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'PRODUCT_NOT_SELLABLE', status: 409 });
  });

  it('la ubicación y el disponible de un producto no se leen con otra organización (ADR-039)', async () => {
    const other = '0193a000-0000-7000-8000-00000000ffff';
    await rw.db.transaction(async (tx) => {
      const inventory = postgresInventory(tx, stockService);
      expect(await inventory.locationOf(ids.org, ids.central, ids.filter)).not.toBeNull();
      expect(await inventory.locationOf(other, ids.central, ids.filter)).toBeNull();
    });
  });
});
