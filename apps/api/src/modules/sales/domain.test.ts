import { describe, expect, it } from 'vitest';
import {
  type MarginPolicy,
  lineMargin,
  priceSale,
  planReturn,
  planVoid,
  resolveMinMargin,
  SaleRuleError,
  type SaleProduct,
  type SaleSettings,
  type StockLine,
  taxesOf,
  money,
  toMoneyText,
} from './internal/domain/index.js';

// Casos calculados a mano ANTES del código (docs/informes/ventas.md, "Casos calculados a mano").
// Fórmula (docs/decisiones-piloto.md, "Modelo de impuestos"):
//   margen = (neto − neto × IVA − neto × IT − costo) ÷ neto, con IVA 13 % e IT 3 %.

const SETTINGS_OFF: SaleSettings = {
  taxes: { iva: '0.13', it: '0.03' },
  belowMarginRequiresAuthorization: false,
};
const SETTINGS_ON: SaleSettings = { ...SETTINGS_OFF, belowMarginRequiresAuthorization: true };

const CAT_FILTROS = 'cat-filtros';
const CAT_FRENOS = 'cat-frenos';

const POLICIES: MarginPolicy[] = [
  { level: 'GLOBAL', refId: null, minMargin: '0.2000' },
  { level: 'CATEGORY', refId: CAT_FILTROS, minMargin: '0.2500' },
  { level: 'PRODUCT', refId: 'p-filtro-especial', minMargin: '0.3000' },
];

function product(id: string, price: string, categoryId: string | null = CAT_FRENOS): SaleProduct {
  return {
    id,
    sku: id.toUpperCase(),
    name: `Producto ${id}`,
    categoryId,
    status: 'ACTIVE',
    priceStatus: 'SELLABLE',
    price,
  };
}

function stock(productId: string, available: number, unitCost: string): StockLine {
  return { productId, locationId: `loc-${productId}`, available, unitCost };
}

const NO_PERMS = { canDiscount: false, canAuthorizeBelowMargin: false };

describe('fórmula de margen (caso obligatorio de decisiones-piloto)', () => {
  it('venta de 100 Bs, compra con factura (costo neto 52,20): 31,80 %', () => {
    const margin = lineMargin({
      net: money('100'),
      cost: money('52.20'),
      taxes: SETTINGS_OFF.taxes,
    });
    expect(toMoneyText(margin)).toBe('0.3180');
  });

  it('venta de 100 Bs, compra sin factura (costo neto 60): 24,00 %', () => {
    const margin = lineMargin({ net: money('100'), cost: money('60'), taxes: SETTINGS_OFF.taxes });
    expect(toMoneyText(margin)).toBe('0.2400');
  });

  it('débito fiscal 13,00 e IT 3,00 sobre 100 Bs', () => {
    expect(taxesOf(money('100'), SETTINGS_OFF.taxes)).toEqual({ iva: '13.0000', it: '3.0000' });
  });

  it('un neto de cero no tiene margen calculable', () => {
    expect(() =>
      lineMargin({ net: money('0'), cost: money('1'), taxes: SETTINGS_OFF.taxes }),
    ).toThrow(SaleRuleError);
  });
});

describe('margen mínimo: producto > categoría > global [SUPUESTO del orden]', () => {
  it('nivel producto: 30 % aunque su categoría tenga 25 %', () => {
    expect(
      resolveMinMargin({ id: 'p-filtro-especial', categoryId: CAT_FILTROS }, POLICIES),
    ).toEqual({ level: 'PRODUCT', minMargin: '0.3000' });
  });

  it('nivel categoría: 25 % para otro filtro', () => {
    expect(resolveMinMargin({ id: 'p-filtro', categoryId: CAT_FILTROS }, POLICIES)).toEqual({
      level: 'CATEGORY',
      minMargin: '0.2500',
    });
  });

  it('nivel global: 20 % para un freno y para un producto sin categoría', () => {
    expect(resolveMinMargin({ id: 'p-freno', categoryId: CAT_FRENOS }, POLICIES)).toEqual({
      level: 'GLOBAL',
      minMargin: '0.2000',
    });
    expect(resolveMinMargin({ id: 'p-suelto', categoryId: null }, POLICIES)).toEqual({
      level: 'GLOBAL',
      minMargin: '0.2000',
    });
  });

  it('sin política global no se puede vender: error, nunca un mínimo inventado', () => {
    const withoutGlobal = POLICIES.filter((p) => p.level !== 'GLOBAL');
    expect(() =>
      resolveMinMargin({ id: 'p-freno', categoryId: CAT_FRENOS }, withoutGlobal),
    ).toThrow(expect.objectContaining({ code: 'MARGIN_POLICY_MISSING' }));
  });
});

describe('venta justo en el mínimo (20 %, precio 100)', () => {
  // costo que deja el margen exacto: 100 × (1 − 0,16) − 100 × 0,20 = 64,00
  it('costo 64,00: margen 20,00 %, no está bajo el mínimo', () => {
    const sale = priceSale({
      lines: [{ product: product('p-freno', '100'), quantity: 1, discount: '0' }],
      stock: [stock('p-freno', 5, '64.0000')],
      policies: POLICIES,
      settings: SETTINGS_ON,
      actor: NO_PERMS,
    });
    expect(sale.lines[0]).toMatchObject({
      margin: '0.2000',
      minMargin: '0.2000',
      belowMinimum: false,
    });
    expect(sale.belowMinimum).toBe(false);
  });

  it('costo 64,0001: el margen redondeado sigue mostrando 0,2000, pero está bajo el mínimo', () => {
    // margen exacto = (84 − 64,0001) / 100 = 0,199999: la comparación usa el valor exacto.
    expect(() =>
      priceSale({
        lines: [{ product: product('p-freno', '100'), quantity: 1, discount: '0' }],
        stock: [stock('p-freno', 5, '64.0001')],
        policies: POLICIES,
        settings: SETTINGS_ON,
        actor: NO_PERMS,
      }),
    ).toThrow(expect.objectContaining({ code: 'BELOW_MARGIN_AUTHORIZATION_REQUIRED' }));
  });
});

describe('descuento, IVA e IT', () => {
  // 2 × 50 = 100, descuento 10 → neto 90. Costo 2 × 30 = 60.
  // margen = (90 × 0,84 − 60) / 90 = 15,6 / 90 = 0,17333… → 0,1733
  // IVA = 90 × 0,13 = 11,70; IT = 90 × 0,03 = 2,70
  const discounted = () =>
    priceSale({
      lines: [{ product: product('p-freno', '50'), quantity: 2, discount: '10' }],
      stock: [stock('p-freno', 5, '30')],
      policies: POLICIES,
      settings: SETTINGS_OFF,
      actor: { canDiscount: true, canAuthorizeBelowMargin: false },
    });

  it('totales, cargas y margen de la línea', () => {
    const sale = discounted();
    expect(sale.lines[0]).toMatchObject({
      unitPrice: '50.0000',
      gross: '100.0000',
      discount: '10.0000',
      net: '90.0000',
      unitCost: '30.0000',
      cost: '60.0000',
      iva: '11.7000',
      it: '2.7000',
      margin: '0.1733',
      minMargin: '0.2000',
      minMarginLevel: 'GLOBAL',
      belowMinimum: true,
    });
    expect(sale.totals).toEqual({
      gross: '100.0000',
      discount: '10.0000',
      total: '90.0000',
      iva: '11.7000',
      it: '2.7000',
    });
  });

  it('con el interruptor apagado, bajo el mínimo es solo una alerta: la venta sigue', () => {
    const sale = discounted();
    expect(sale.belowMinimum).toBe(true);
    expect(sale.authorization).toBeNull();
  });

  it('sin venta.descuento, un descuento se rechaza', () => {
    expect(() =>
      priceSale({
        lines: [{ product: product('p-freno', '50'), quantity: 2, discount: '10' }],
        stock: [stock('p-freno', 5, '30')],
        policies: POLICIES,
        settings: SETTINGS_OFF,
        actor: NO_PERMS,
      }),
    ).toThrow(expect.objectContaining({ code: 'DISCOUNT_NOT_ALLOWED' }));
  });

  it('un descuento mayor que el bruto se rechaza', () => {
    expect(() =>
      priceSale({
        lines: [{ product: product('p-freno', '50'), quantity: 2, discount: '100' }],
        stock: [stock('p-freno', 5, '30')],
        policies: POLICIES,
        settings: SETTINGS_OFF,
        actor: { canDiscount: true, canAuthorizeBelowMargin: false },
      }),
    ).toThrow(expect.objectContaining({ code: 'DISCOUNT_TOO_LARGE' }));
  });
});

describe('interruptor de venta bajo margen (organization_setting)', () => {
  const below = (actor = NO_PERMS, reason?: string) =>
    priceSale({
      lines: [{ product: product('p-freno', '100'), quantity: 1, discount: '0' }],
      stock: [stock('p-freno', 5, '70')],
      policies: POLICIES,
      settings: SETTINGS_ON,
      actor,
      ...(reason === undefined ? {} : { authorization: { reason } }),
    });

  it('activo: sin venta.bajo_margen se rechaza', () => {
    expect(() => below(NO_PERMS, 'cliente frecuente')).toThrow(
      expect.objectContaining({ code: 'BELOW_MARGIN_AUTHORIZATION_REQUIRED' }),
    );
  });

  it('activo: con el permiso pero sin motivo se rechaza', () => {
    expect(() => below({ canDiscount: false, canAuthorizeBelowMargin: true })).toThrow(
      expect.objectContaining({ code: 'BELOW_MARGIN_REASON_REQUIRED' }),
    );
  });

  it('activo: con el permiso y motivo, queda autorizada con el motivo', () => {
    const sale = below(
      { canDiscount: false, canAuthorizeBelowMargin: true },
      '  cliente frecuente ',
    );
    expect(sale.authorization).toEqual({ reason: 'cliente frecuente' });
    expect(sale.belowMinimum).toBe(true);
  });

  it('apagado: el mismo caso pasa sin pedir nada', () => {
    const sale = priceSale({
      lines: [{ product: product('p-freno', '100'), quantity: 1, discount: '0' }],
      stock: [stock('p-freno', 5, '70')],
      policies: POLICIES,
      settings: SETTINGS_OFF,
      actor: NO_PERMS,
    });
    expect(sale.belowMinimum).toBe(true);
    expect(sale.authorization).toBeNull();
  });

  it('activo y sobre el mínimo: no pide autorización aunque mande motivo', () => {
    const sale = priceSale({
      lines: [{ product: product('p-freno', '100'), quantity: 1, discount: '0' }],
      stock: [stock('p-freno', 5, '50')],
      policies: POLICIES,
      settings: SETTINGS_ON,
      actor: NO_PERMS,
      authorization: { reason: 'no hace falta' },
    });
    expect(sale.authorization).toBeNull();
  });
});

describe('reglas de la venta', () => {
  const base = { policies: POLICIES, settings: SETTINGS_OFF, actor: NO_PERMS };

  it('un producto con precio pendiente no se vende', () => {
    const pending = {
      ...product('p-freno', '100'),
      priceStatus: 'PRICE_PENDING' as const,
      price: null,
    };
    expect(() =>
      priceSale({
        ...base,
        lines: [{ product: pending, quantity: 1, discount: '0' }],
        stock: [stock('p-freno', 5, '10')],
      }),
    ).toThrow(expect.objectContaining({ code: 'PRODUCT_NOT_SELLABLE' }));
  });

  it('stock insuficiente en la sucursal: error y sin venta parcial', () => {
    expect(() =>
      priceSale({
        ...base,
        lines: [
          { product: product('a', '100'), quantity: 1, discount: '0' },
          { product: product('b', '100'), quantity: 3, discount: '0' },
        ],
        stock: [stock('a', 5, '10'), stock('b', 2, '10')],
      }),
    ).toThrow(expect.objectContaining({ code: 'INSUFFICIENT_STOCK' }));
  });

  it('un producto sin costo en la sucursal no se vende: sin costo no hay margen', () => {
    expect(() =>
      priceSale({
        ...base,
        lines: [{ product: product('a', '100'), quantity: 1, discount: '0' }],
        stock: [{ productId: 'a', locationId: 'loc-a', available: 5, unitCost: null }],
      }),
    ).toThrow(expect.objectContaining({ code: 'COST_UNKNOWN' }));
  });

  it('el mismo producto dos veces en una venta se rechaza', () => {
    expect(() =>
      priceSale({
        ...base,
        lines: [
          { product: product('a', '100'), quantity: 1, discount: '0' },
          { product: product('a', '100'), quantity: 1, discount: '0' },
        ],
        stock: [stock('a', 5, '10')],
      }),
    ).toThrow(expect.objectContaining({ code: 'DUPLICATE_PRODUCT' }));
  });

  it('congela costo, tasas, margen y ubicación en cada línea', () => {
    const sale = priceSale({
      ...base,
      lines: [{ product: product('a', '100'), quantity: 2, discount: '0' }],
      stock: [stock('a', 5, '40')],
    });
    expect(sale.lines[0]).toMatchObject({
      unitCost: '40.0000',
      ivaRate: '0.1300',
      itRate: '0.0300',
      locationId: 'loc-a',
      margin: '0.4400',
    });
    expect(sale.movements).toEqual([
      { productId: 'a', locationId: 'loc-a', quantity: -2, unitCost: '40.0000', type: 'SALE' },
    ]);
  });
});

describe('anulación', () => {
  const sold = () => ({
    status: 'COMPLETED' as const,
    createdAt: new Date('2026-11-17T14:00:00Z'),
    items: [
      {
        id: 'i1',
        productId: 'a',
        locationId: 'loc-a',
        quantity: 3,
        unitCost: '40.0000',
        net: '300.0000',
      },
    ],
    returnedByItem: new Map<string, number>(),
  });

  it('genera el movimiento inverso al costo congelado y en la ubicación original', () => {
    const plan = planVoid(sold(), {
      reason: 'error de cobro',
      now: new Date('2026-11-17T20:00:00Z'),
    });
    expect(plan.movements).toEqual([
      { productId: 'a', locationId: 'loc-a', quantity: 3, unitCost: '40.0000', type: 'SALE_VOID' },
    ]);
    expect(plan.reason).toBe('error de cobro');
  });

  it('una venta anulada no se anula dos veces', () => {
    expect(() =>
      planVoid(
        { ...sold(), status: 'VOIDED' },
        { reason: 'otra vez', now: new Date('2026-11-17T20:00:00Z') },
      ),
    ).toThrow(expect.objectContaining({ code: 'SALE_ALREADY_VOIDED' }));
  });

  it('motivo obligatorio', () => {
    expect(() =>
      planVoid(sold(), { reason: '   ', now: new Date('2026-11-17T20:00:00Z') }),
    ).toThrow(expect.objectContaining({ code: 'REASON_REQUIRED' }));
  });

  it('una venta con devoluciones no se anula: se devuelve el resto [SUPUESTO]', () => {
    const withReturn = { ...sold(), returnedByItem: new Map([['i1', 1]]) };
    expect(() =>
      planVoid(withReturn, { reason: 'error', now: new Date('2026-11-17T20:00:00Z') }),
    ).toThrow(expect.objectContaining({ code: 'SALE_HAS_RETURNS' }));
  });

  it('solo la misma jornada en La Paz (UTC−4) [SUPUESTO, FLUJOS F8]', () => {
    // 14:00 UTC del 17 = 10:00 en La Paz; 04:30 UTC del 18 = 00:30 del 18 en La Paz.
    expect(() =>
      planVoid(sold(), { reason: 'tarde', now: new Date('2026-11-18T04:30:00Z') }),
    ).toThrow(expect.objectContaining({ code: 'VOID_WINDOW_CLOSED' }));
    expect(() =>
      planVoid(sold(), { reason: 'a tiempo', now: new Date('2026-11-18T03:59:00Z') }),
    ).not.toThrow();
  });
});

describe('devolución parcial', () => {
  // 3 × 40 = 120, descuento 6 → neto 114. Devolver 1: reembolso 114 × 1/3 = 38,0000.
  const sold = (returned = 0) => ({
    status: 'COMPLETED' as const,
    createdAt: new Date('2026-11-17T14:00:00Z'),
    items: [
      {
        id: 'i1',
        productId: 'a',
        locationId: 'loc-a',
        quantity: 3,
        unitCost: '25.5000',
        net: '114.0000',
      },
    ],
    returnedByItem: new Map([['i1', returned]]),
  });

  it('repone en la sucursal y la ubicación indicadas, al costo congelado', () => {
    const plan = planReturn(sold(), {
      items: [{ saleItemId: 'i1', quantity: 1 }],
      reason: 'no le sirvió',
      locationId: 'loc-otra-sucursal',
    });
    expect(plan.movements).toEqual([
      {
        productId: 'a',
        locationId: 'loc-otra-sucursal',
        quantity: 1,
        unitCost: '25.5000',
        type: 'SALE_RETURN',
      },
    ]);
    expect(plan.items).toEqual([
      { saleItemId: 'i1', productId: 'a', quantity: 1, refund: '38.0000' },
    ]);
    expect(plan.refundTotal).toBe('38.0000');
  });

  it('no se devuelve más de lo vendido menos lo ya devuelto', () => {
    expect(() =>
      planReturn(sold(2), {
        items: [{ saleItemId: 'i1', quantity: 2 }],
        reason: 'x',
        locationId: 'loc-a',
      }),
    ).toThrow(expect.objectContaining({ code: 'RETURN_EXCEEDS_SOLD' }));
    expect(() =>
      planReturn(sold(2), {
        items: [{ saleItemId: 'i1', quantity: 1 }],
        reason: 'x',
        locationId: 'loc-a',
      }),
    ).not.toThrow();
  });

  it('una venta anulada no admite devoluciones', () => {
    expect(() =>
      planReturn(
        { ...sold(), status: 'VOIDED' },
        {
          items: [{ saleItemId: 'i1', quantity: 1 }],
          reason: 'x',
          locationId: 'loc-a',
        },
      ),
    ).toThrow(expect.objectContaining({ code: 'SALE_VOIDED' }));
  });

  it('ítem que no es de la venta y motivo vacío', () => {
    expect(() =>
      planReturn(sold(), {
        items: [{ saleItemId: 'otro', quantity: 1 }],
        reason: 'x',
        locationId: 'l',
      }),
    ).toThrow(expect.objectContaining({ code: 'SALE_ITEM_NOT_FOUND' }));
    expect(() =>
      planReturn(sold(), {
        items: [{ saleItemId: 'i1', quantity: 1 }],
        reason: ' ',
        locationId: 'l',
      }),
    ).toThrow(expect.objectContaining({ code: 'REASON_REQUIRED' }));
  });
});
