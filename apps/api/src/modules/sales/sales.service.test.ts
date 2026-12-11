import type { PermissionKey } from '@sisrep/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SaleProduct } from './internal/domain/index.js';
import { DEFAULT_SETTINGS, MemorySalesStore } from './internal/memory/memory-store.js';
import type { SalesActor } from './internal/ports.js';
import { QuotesService } from './internal/quotes.service.js';
import { SalesService } from './internal/sales.service.js';

const ORG = 'org-1';
const BR1 = 'branch-1';
const BR2 = 'branch-2';
const SELLER = 'user-seller';
const ADMIN = 'user-admin';
const NOW = new Date('2026-11-17T15:00:00Z');

const SELLER_PERMS: PermissionKey[] = ['venta.crear'];
const ADMIN_PERMS: PermissionKey[] = [
  'venta.crear',
  'venta.descuento',
  'venta.bajo_margen',
  'venta.anular',
  'venta.devolver',
];

function actor(
  userId: string,
  perms: PermissionKey[],
  branchId = BR1,
  extra: Record<string, PermissionKey[]> = {},
): SalesActor {
  return {
    organizationId: ORG,
    userId,
    branchId,
    requestId: 'req-test',
    ip: null,
    userAgent: null,
    can: (key, branch = branchId) =>
      Promise.resolve(
        branch === branchId ? perms.includes(key) : (extra[branch] ?? []).includes(key),
      ),
  };
}

function product(id: string, price: string, categoryId = 'cat-1'): SaleProduct {
  return {
    id,
    sku: id.toUpperCase(),
    name: `Repuesto ${id}`,
    categoryId,
    status: 'ACTIVE',
    priceStatus: 'SELLABLE',
    price,
  };
}

let store: MemorySalesStore;
let sales: SalesService;
let quotes: QuotesService;
const clock = { now: () => NOW };

beforeEach(() => {
  store = new MemorySalesStore();
  sales = new SalesService(store, clock);
  quotes = new QuotesService(store, clock, sales);
  store.addProduct(ORG, product('a', '100'));
  store.addProduct(ORG, product('b', '50'));
  store.setStock(ORG, BR1, 'a', { locationId: 'br1-loc-a', available: 10, unitCost: '40' });
  store.setStock(ORG, BR1, 'b', { locationId: 'br1-loc-b', available: 10, unitCost: '45' });
  store.setStock(ORG, BR2, 'a', { locationId: 'br2-loc-a', available: 0, unitCost: '40' });
  store.setPolicies(ORG, [{ level: 'GLOBAL', refId: null, minMargin: '0.2000' }]);
  store.setName(ORG, 'Repuestos Demo');
  store.setName(BR1, 'Central');
  store.setName(SELLER, 'Vendedor Uno');
});

const cash = (amount: string) => ({ method: 'CASH' as const, amount });

describe('venta rápida', () => {
  it('descuenta stock de la sucursal del vendedor con un movimiento de kardex y congela el costo', async () => {
    const { sale } = await sales.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 2 }],
      payment: cash('250'),
      physicalInvoiceNumber: '  001-123 ',
    });
    expect(sale).toMatchObject({
      number: 1,
      status: 'COMPLETED',
      branchId: BR1,
      sellerUserId: SELLER,
      physicalInvoiceNumber: '001-123',
      totals: { total: '200.0000' },
      payment: { method: 'CASH', amount: '250.0000', change: '50.0000' },
    });
    expect(sale.lines[0]).toMatchObject({
      unitCost: '40.0000',
      locationId: 'br1-loc-a',
      margin: '0.4400',
    });
    expect(store.available(ORG, BR1, 'a')).toBe(8);
    expect(store.movements).toEqual([
      expect.objectContaining({
        branchId: BR1,
        productId: 'a',
        locationId: 'br1-loc-a',
        quantity: -2,
        unitCost: '40.0000',
        type: 'SALE',
        reference: { kind: 'SALE', documentId: sale.id, reason: 'Venta N.º 1', userId: SELLER },
      }),
    ]);
    expect(store.auditEvents).toEqual([
      expect.objectContaining({ action: 'sale.created', entityId: sale.id, actorUserId: SELLER }),
    ]);
  });

  it('el costo congelado no cambia si después cambia el costo del inventario', async () => {
    const { sale } = await sales.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
      payment: cash('100'),
    });
    store.setStock(ORG, BR1, 'a', { locationId: 'br1-loc-a', available: 9, unitCost: '99' });
    const again = await sales.get(actor(SELLER, SELLER_PERMS), sale.id);
    expect(again.sale.lines[0]?.unitCost).toBe('40.0000');
  });

  it('si el kardex falla, no queda venta, ni movimiento, ni auditoría', async () => {
    store.failOnMovement = true;
    await expect(
      sales.create(actor(SELLER, SELLER_PERMS), {
        lines: [{ productId: 'a', quantity: 1 }],
        payment: cash('100'),
      }),
    ).rejects.toThrow('falla inyectada');
    expect(store.salesCount).toBe(0);
    expect(store.movements).toEqual([]);
    expect(store.auditEvents).toEqual([]);
    expect(store.available(ORG, BR1, 'a')).toBe(10);
  });

  it('un producto de otra organización no existe para esta venta', async () => {
    store.addProduct('otra-org', product('x', '10'));
    await expect(
      sales.create(actor(SELLER, SELLER_PERMS), {
        lines: [{ productId: 'x', quantity: 1 }],
        payment: cash('10'),
      }),
    ).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
  });

  it('el pago menor que el total se rechaza', async () => {
    await expect(
      sales.create(actor(SELLER, SELLER_PERMS), {
        lines: [{ productId: 'a', quantity: 1 }],
        payment: cash('99.99'),
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_INSUFFICIENT' });
  });
});

describe('interruptor de venta bajo margen', () => {
  // 'b': precio 50, costo 45 → margen (42 − 45) / 50 = −0,06, bajo el 20 %.
  const belowSale = (who: SalesActor, reason?: string) =>
    sales.create(who, {
      lines: [{ productId: 'b', quantity: 1 }],
      payment: cash('50'),
      ...(reason === undefined ? {} : { belowMarginAuthorization: { reason } }),
    });

  it('apagado (por defecto): vende y solo deja la alerta', async () => {
    const { sale } = await belowSale(actor(SELLER, SELLER_PERMS));
    expect(sale.belowMinimum).toBe(true);
    expect(sale.authorization).toBeNull();
    expect(store.auditEvents.map((e) => e.action)).toEqual(['sale.created']);
  });

  it('encendido: el vendedor sin venta.bajo_margen no puede vender', async () => {
    store.setSettings(ORG, {
      taxes: { iva: '0.13', it: '0.03' },
      belowMarginRequiresAuthorization: true,
    });
    await expect(belowSale(actor(SELLER, SELLER_PERMS), 'se lo prometí')).rejects.toMatchObject({
      code: 'BELOW_MARGIN_AUTHORIZATION_REQUIRED',
    });
    expect(store.salesCount).toBe(0);
  });

  it('encendido: el ADMIN autoriza con motivo y queda en auditoría', async () => {
    store.setSettings(ORG, {
      taxes: { iva: '0.13', it: '0.03' },
      belowMarginRequiresAuthorization: true,
    });
    const { sale } = await belowSale(actor(ADMIN, ADMIN_PERMS), 'liquidación de stock viejo');
    expect(sale.authorization).toEqual({
      method: 'SESSION',
      reason: 'liquidación de stock viejo',
      authorizedByUserId: ADMIN,
    });
    expect(store.auditEvents).toEqual([
      expect.objectContaining({ action: 'sale.created', entityId: sale.id }),
      expect.objectContaining({
        action: 'sale.below_margin_authorized',
        entityId: sale.id,
        reason: 'liquidación de stock viejo',
        approverUserId: ADMIN,
        actorUserId: ADMIN,
      }),
    ]);
  });

  it('las tasas de IVA e IT salen de la configuración de la organización', async () => {
    store.setSettings(ORG, {
      taxes: { iva: '0.10', it: '0.05' },
      belowMarginRequiresAuthorization: false,
    });
    const { sale } = await sales.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
      payment: cash('100'),
    });
    // (100 − 10 − 5 − 40) / 100 = 0,45
    expect(sale.lines[0]).toMatchObject({
      ivaRate: '0.1000',
      itRate: '0.0500',
      iva: '10.0000',
      it: '5.0000',
      margin: '0.4500',
    });
  });
});

describe('anulación', () => {
  it('movimiento inverso, motivo, auditoría; una segunda anulación se rechaza', async () => {
    const { sale } = await sales.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 3 }],
      payment: cash('300'),
    });
    const voided = await sales.void(actor(ADMIN, ADMIN_PERMS), sale.id, {
      reason: 'cobro duplicado',
    });
    expect(voided.sale).toMatchObject({
      status: 'VOIDED',
      voided: { reason: 'cobro duplicado', byUserId: ADMIN },
    });
    expect(store.available(ORG, BR1, 'a')).toBe(10);
    expect(store.movements.at(-1)).toMatchObject({
      type: 'SALE_VOID',
      quantity: 3,
      locationId: 'br1-loc-a',
      unitCost: '40.0000',
      reference: {
        kind: 'SALE_VOID',
        documentId: sale.id,
        reason: 'cobro duplicado',
        userId: ADMIN,
      },
    });
    expect(store.auditEvents.at(-1)).toMatchObject({
      action: 'sale.voided',
      reason: 'cobro duplicado',
    });

    await expect(
      sales.void(actor(ADMIN, ADMIN_PERMS), sale.id, { reason: 'otra vez' }),
    ).rejects.toMatchObject({
      code: 'SALE_ALREADY_VOIDED',
    });
    expect(store.available(ORG, BR1, 'a')).toBe(10);
  });

  it('sin venta.anular en la sucursal de la venta: no la encuentra', async () => {
    const { sale } = await sales.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
      payment: cash('100'),
    });
    await expect(
      sales.void(actor(SELLER, SELLER_PERMS), sale.id, { reason: 'x' }),
    ).rejects.toMatchObject({
      code: 'SALE_NOT_FOUND',
    });
  });
});

describe('devolución', () => {
  it('parcial: repone en la sucursal y ubicación indicadas, al costo congelado', async () => {
    const { sale } = await sales.create(actor(ADMIN, ADMIN_PERMS), {
      lines: [{ productId: 'a', quantity: 3, discount: '6' }],
      payment: cash('294'),
    });
    const itemId = sale.lines[0]!.id;
    const admin = actor(ADMIN, ADMIN_PERMS, BR1, { [BR2]: ['venta.devolver'] });
    const result = await sales.return(admin, sale.id, {
      items: [{ saleItemId: itemId, quantity: 1 }],
      reason: 'no le sirvió',
      branchId: BR2,
      locationId: 'br2-loc-a',
      refundMethod: 'CASH',
    });
    // neto 294, 1 de 3: 98,0000
    expect(result.returns).toEqual([
      expect.objectContaining({ branchId: BR2, locationId: 'br2-loc-a', refundTotal: '98.0000' }),
    ]);
    expect(store.available(ORG, BR2, 'a')).toBe(1);
    expect(store.available(ORG, BR1, 'a')).toBe(7);
    expect(store.movements.at(-1)).toMatchObject({
      branchId: BR2,
      locationId: 'br2-loc-a',
      quantity: 1,
      unitCost: '40.0000',
      type: 'SALE_RETURN',
    });
    expect(store.auditEvents.at(-1)).toMatchObject({
      action: 'sale.returned',
      reason: 'no le sirvió',
    });
  });

  it('la ubicación indicada tiene que ser la del producto en esa sucursal (ADR-016)', async () => {
    const { sale } = await sales.create(actor(ADMIN, ADMIN_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
      payment: cash('100'),
    });
    await expect(
      sales.return(actor(ADMIN, ADMIN_PERMS), sale.id, {
        items: [{ saleItemId: sale.lines[0]!.id, quantity: 1 }],
        reason: 'x',
        branchId: BR1,
        locationId: 'otra-ubicacion',
        refundMethod: 'CASH',
      }),
    ).rejects.toMatchObject({ code: 'RETURN_LOCATION_MISMATCH' });
  });

  it('sin venta.devolver en la sucursal indicada se rechaza', async () => {
    const { sale } = await sales.create(actor(ADMIN, ADMIN_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
      payment: cash('100'),
    });
    await expect(
      sales.return(actor(ADMIN, ADMIN_PERMS), sale.id, {
        items: [{ saleItemId: sale.lines[0]!.id, quantity: 1 }],
        reason: 'x',
        branchId: BR2,
        locationId: 'br2-loc-a',
        refundMethod: 'CASH',
      }),
    ).rejects.toMatchObject({ code: 'SALE_NOT_FOUND' });
  });
});

// Reglas que el dueño todavía no decidió (organization_setting): el valor por defecto es lo que el
// sistema ya hacía y, en H2, lo más estricto. docs/decisiones-pendientes.md.
describe('reglas configurables de anulación y devolución', () => {
  const setRules = (rules: NonNullable<typeof DEFAULT_SETTINGS.rules>) =>
    store.setSettings(ORG, { ...DEFAULT_SETTINGS, rules });
  const sell = async () =>
    (
      await sales.create(actor(ADMIN, ADMIN_PERMS), {
        lines: [{ productId: 'a', quantity: 2 }],
        payment: cash('200'),
      })
    ).sale;
  const tomorrow = () => new SalesService(store, { now: () => new Date('2026-11-18T15:00:00Z') });

  it('anulación: por defecto, una venta de cualquier fecha', async () => {
    const sale = await sell();
    const voided = await tomorrow().void(actor(ADMIN, ADMIN_PERMS), sale.id, { reason: 'error' });
    expect(voided.sale.status).toBe('VOIDED');
  });

  it('anulación SAME_DAY: la de ayer se rechaza sin tocar el stock; la de hoy pasa', async () => {
    setRules({ voidWindow: 'SAME_DAY' });
    const sale = await sell();
    await expect(
      tomorrow().void(actor(ADMIN, ADMIN_PERMS), sale.id, { reason: 'error' }),
    ).rejects.toMatchObject({ code: 'SALE_VOID_WINDOW_CLOSED' });
    expect(store.available(ORG, BR1, 'a')).toBe(8);
    expect(store.movements.filter((m) => m.type === 'SALE_VOID')).toHaveLength(0);
    const today = await sales.void(actor(ADMIN, ADMIN_PERMS), sale.id, { reason: 'error' });
    expect(today.sale.status).toBe('VOIDED');
    expect(store.available(ORG, BR1, 'a')).toBe(10);
  });

  it('anulación OPEN_CASH: con la caja de ese día cerrada se rechaza; abierta pasa', async () => {
    setRules({ voidWindow: 'OPEN_CASH' });
    const sale = await sell();
    store.closedDays.add(`${ORG}|${BR1}|2026-11-17`);
    await expect(
      sales.void(actor(ADMIN, ADMIN_PERMS), sale.id, { reason: 'error' }),
    ).rejects.toMatchObject({ code: 'SALE_VOID_WINDOW_CLOSED' });
    expect(store.available(ORG, BR1, 'a')).toBe(8);
    store.closedDays.clear();
    expect(
      (await sales.void(actor(ADMIN, ADMIN_PERMS), sale.id, { reason: 'error' })).sale.status,
    ).toBe('VOIDED');
  });

  const giveBack = (who: SalesActor, saleId: string, lineId: string, location?: string) =>
    sales.return(who, saleId, {
      items: [{ saleItemId: lineId, quantity: 1 }],
      reason: 'no sirve',
      branchId: BR2,
      ...(location !== undefined && { locationId: location }),
      refundMethod: 'CASH',
    });

  it('H2: por defecto (el más estricto) hace falta venta.devolver también en la sucursal de la venta', async () => {
    const sale = await sell();
    // Solo tiene venta.devolver en BR2, la sucursal que repone.
    const onlyBr2 = actor(ADMIN, ADMIN_PERMS, BR2);
    await expect(giveBack(onlyBr2, sale.id, sale.lines[0]!.id, 'br2-loc-a')).rejects.toMatchObject({
      code: 'SALE_NOT_FOUND',
    });
    expect(store.available(ORG, BR2, 'a')).toBe(0);
    expect(store.movements.filter((m) => m.type === 'SALE_RETURN')).toHaveLength(0);
    // Con el permiso en las dos sucursales pasa.
    const both = actor(ADMIN, ADMIN_PERMS, BR2, { [BR1]: ['venta.devolver'] });
    expect((await giveBack(both, sale.id, sale.lines[0]!.id, 'br2-loc-a')).returns).toHaveLength(1);
  });

  it('H2 con RESTOCK_BRANCH vuelve al comportamiento anterior: basta la sucursal que repone', async () => {
    setRules({ returnPermission: 'RESTOCK_BRANCH' });
    const sale = await sell();
    const onlyBr2 = actor(ADMIN, ADMIN_PERMS, BR2);
    expect((await giveBack(onlyBr2, sale.id, sale.lines[0]!.id, 'br2-loc-a')).returns).toHaveLength(
      1,
    );
  });

  it('ubicación: por defecto la indica quien devuelve; sin indicarla, 422', async () => {
    const sale = await sell();
    const both = actor(ADMIN, ADMIN_PERMS, BR2, { [BR1]: ['venta.devolver'] });
    await expect(giveBack(both, sale.id, sale.lines[0]!.id)).rejects.toMatchObject({
      code: 'RETURN_LOCATION_REQUIRED',
    });
  });

  it('ubicación PRODUCT_ZONE: la pone la API con la zona del producto en la sucursal', async () => {
    setRules({ returnLocation: 'PRODUCT_ZONE' });
    const sale = await sell();
    const both = actor(ADMIN, ADMIN_PERMS, BR2, { [BR1]: ['venta.devolver'] });
    const result = await giveBack(both, sale.id, sale.lines[0]!.id);
    expect(result.returns[0]).toMatchObject({ branchId: BR2, locationId: 'br2-loc-a' });
    expect(store.available(ORG, BR2, 'a')).toBe(1);
  });
});

describe('venta por número', () => {
  it('la encuentra con venta.crear en su sucursal; desde otra sucursal o sin permiso es SALE_NOT_FOUND', async () => {
    const seller = actor(SELLER, SELLER_PERMS);
    const { sale } = await sales.create(seller, {
      lines: [{ productId: 'a', quantity: 1 }],
      payment: cash('100'),
    });
    expect((await sales.getByNumber(seller, sale.number)).sale.id).toBe(sale.id);
    await expect(sales.getByNumber(seller, sale.number + 1)).rejects.toMatchObject({
      code: 'SALE_NOT_FOUND',
    });
    await expect(sales.getByNumber(actor(SELLER, [], BR2), sale.number)).rejects.toMatchObject({
      code: 'SALE_NOT_FOUND',
    });
  });
});

describe('cotización', () => {
  it('se crea sin reservar stock, se lista, se imprime sin costos y se convierte una sola vez', async () => {
    const seller = actor(SELLER, SELLER_PERMS);
    const quote = await quotes.create(seller, { lines: [{ productId: 'a', quantity: 2 }] });
    expect(quote).toMatchObject({ number: 1, status: 'OPEN', totals: { total: '200.0000' } });
    expect(store.available(ORG, BR1, 'a')).toBe(10);
    expect(store.auditEvents.at(-1)).toMatchObject({ action: 'quote.created' });

    expect((await quotes.list(seller, { limit: 10 })).map((q) => q.id)).toEqual([quote.id]);

    const html = await quotes.print(seller, quote.id);
    expect(html).toContain('Cotización N.º 1');
    expect(html).toContain('Repuestos Demo');
    expect(html).toContain('Bs 200,00');
    expect(html).toContain('IVA incluido (13 %)');
    expect(html).toContain('Bs 26,00');
    expect(html).toContain('IT (3 %)');
    expect(html).not.toMatch(/40[.,]00|costo|margen/i);

    const converted = await quotes.convert(seller, quote.id, { payment: cash('200') });
    expect(converted.sale).toMatchObject({ quoteId: quote.id, totals: { total: '200.0000' } });
    expect(store.available(ORG, BR1, 'a')).toBe(8);
    await expect(quotes.convert(seller, quote.id, { payment: cash('200') })).rejects.toMatchObject({
      code: 'QUOTE_NOT_OPEN',
    });
  });

  it('la conversión respeta el precio cotizado aunque el precio aprobado cambie [SUPUESTO]', async () => {
    const seller = actor(SELLER, SELLER_PERMS);
    const quote = await quotes.create(seller, { lines: [{ productId: 'a', quantity: 1 }] });
    store.addProduct(ORG, product('a', '120'));
    const { sale } = await quotes.convert(seller, quote.id, { payment: cash('100') });
    expect(sale.lines[0]?.unitPrice).toBe('100.0000');
  });

  it('bajo el margen: el ADMIN convierte la cotización del vendedor; la venta queda a nombre del vendedor y el ADMIN como autorizador', async () => {
    store.setSettings(ORG, {
      taxes: { iva: '0.13', it: '0.03' },
      belowMarginRequiresAuthorization: true,
    });
    const quote = await quotes.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'b', quantity: 1 }],
    });
    const { sale } = await quotes.convert(actor(ADMIN, ADMIN_PERMS), quote.id, {
      payment: cash('50'),
      belowMarginAuthorization: { reason: 'cliente frecuente' },
    });
    expect(sale).toMatchObject({
      sellerUserId: SELLER,
      sessionUserId: ADMIN,
      belowMinimum: true,
      authorization: { method: 'SESSION', reason: 'cliente frecuente', authorizedByUserId: ADMIN },
    });
    expect(
      store.auditEvents.find((e) => e.action === 'sale.below_margin_authorized'),
    ).toMatchObject({ approverUserId: ADMIN, actorUserId: ADMIN });
  });

  it('quien convierte la cotización de otro no pasa a ser el vendedor', async () => {
    const quote = await quotes.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
    });
    const { sale } = await quotes.convert(actor(ADMIN, ADMIN_PERMS), quote.id, {
      payment: cash('100'),
    });
    expect(sale).toMatchObject({ sellerUserId: SELLER, sessionUserId: ADMIN, authorization: null });
  });

  it('una cotización vencida no se convierte', async () => {
    const seller = actor(SELLER, SELLER_PERMS);
    const quote = await quotes.create(seller, { lines: [{ productId: 'a', quantity: 1 }] });
    const later = new QuotesService(store, { now: () => new Date('2026-12-03T15:00:01Z') }, sales);
    await expect(later.convert(seller, quote.id, { payment: cash('100') })).rejects.toMatchObject({
      code: 'QUOTE_EXPIRED',
    });
  });

  it('el HTML escapa el texto del catálogo', async () => {
    store.addProduct(ORG, { ...product('a', '100'), name: '<script>alert(1)</script> & "x"' });
    const quote = await quotes.create(actor(SELLER, SELLER_PERMS), {
      lines: [{ productId: 'a', quantity: 1 }],
    });
    const html = await quotes.print(actor(SELLER, SELLER_PERMS), quote.id);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
  });
});
