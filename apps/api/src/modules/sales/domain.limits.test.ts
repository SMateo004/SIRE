import { describe, expect, it } from 'vitest';
import {
  type MarginPolicy,
  MAX_QUANTITY,
  money,
  planReturn,
  planVoid,
  priceForMargin,
  priceQuote,
  priceSale,
  QUOTE_VALIDITY_DAYS,
  quoteToSaleLines,
  resolveMinMargin,
  SaleRuleError,
  type SaleProduct,
  settlePayment,
  type StockLine,
} from './internal/domain/index.js';

// Bordes del dominio de ventas, escritos después de la mutación completa (OLEADA 5): cada caso mata un
// mutante que los tests anteriores dejaban vivo (límite de cantidad, stock exacto, descuento, vigencia
// de la cotización, redondeo de devoluciones).
const TAXES = { iva: '0.13', it: '0.03' };
const SETTINGS = { taxes: TAXES, belowMarginRequiresAuthorization: false };
const POLICIES: MarginPolicy[] = [{ level: 'GLOBAL', refId: null, minMargin: '0.0000' }];
const ACTOR = { canDiscount: false, canAuthorizeBelowMargin: false };

const product = (over: Partial<SaleProduct> = {}): SaleProduct => ({
  id: 'p1',
  sku: 'P1',
  name: 'Producto 1',
  categoryId: null,
  status: 'ACTIVE',
  priceStatus: 'SELLABLE',
  price: '50',
  ...over,
});
const stockOf = (over: Partial<StockLine> = {}): StockLine => ({
  productId: 'p1',
  locationId: 'loc-1',
  available: 5,
  unitCost: '10',
  ...over,
});
const sell = (
  line: Partial<{ quantity: number; discount: string; discountPreapproved: boolean }> = {},
  opts: { product?: SaleProduct; stock?: StockLine[]; actor?: typeof ACTOR } = {},
) =>
  priceSale({
    lines: [{ product: opts.product ?? product(), quantity: 1, discount: '0', ...line }],
    stock: opts.stock ?? [stockOf({ available: MAX_QUANTITY + 10 })],
    policies: POLICIES,
    settings: SETTINGS,
    actor: opts.actor ?? ACTOR,
  });
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SaleRuleError) return error.code;
    throw error;
  }
  return 'OK';
};

describe('cantidad', () => {
  it('acepta de 1 a 100.000 enteras y rechaza el resto', () => {
    expect(MAX_QUANTITY).toBe(100_000);
    expect(codeOf(() => sell({ quantity: 1 }))).toBe('OK');
    expect(codeOf(() => sell({ quantity: MAX_QUANTITY }))).toBe('OK');
    for (const bad of [0, -1, 1.5, Number.NaN, MAX_QUANTITY + 1]) {
      expect(
        codeOf(() => sell({ quantity: bad })),
        String(bad),
      ).toBe('INVALID_QUANTITY');
    }
  });
});

describe('venta: stock, precio y descuento', () => {
  it('se puede vender exactamente lo disponible, no una unidad más', () => {
    expect(codeOf(() => sell({ quantity: 5 }, { stock: [stockOf({ available: 5 })] }))).toBe('OK');
    expect(codeOf(() => sell({ quantity: 6 }, { stock: [stockOf({ available: 5 })] }))).toBe(
      'INSUFFICIENT_STOCK',
    );
  });

  it('sin línea de stock, o con la línea sin ubicación, no se vende', () => {
    expect(codeOf(() => sell({}, { stock: [] }))).toBe('PRODUCT_NOT_STOCKED');
    expect(codeOf(() => sell({}, { stock: [stockOf({ locationId: null })] }))).toBe(
      'PRODUCT_NOT_STOCKED',
    );
    expect(codeOf(() => sell({}, { stock: [stockOf({ unitCost: null })] }))).toBe('COST_UNKNOWN');
  });

  it('cada condición por sí sola vuelve invendible al producto', () => {
    expect(codeOf(() => sell({}, { product: product({ status: 'DISCONTINUED' }) }))).toBe(
      'PRODUCT_NOT_SELLABLE',
    );
    expect(codeOf(() => sell({}, { product: product({ priceStatus: 'PRICE_PENDING' }) }))).toBe(
      'PRODUCT_NOT_SELLABLE',
    );
    expect(codeOf(() => sell({}, { product: product({ price: null }) }))).toBe(
      'PRODUCT_NOT_SELLABLE',
    );
  });

  it('un importe ilegible se rechaza; el descuento cero no pide permiso, uno positivo sí', () => {
    expect(codeOf(() => sell({ discount: 'abc' }))).toBe('INVALID_AMOUNT');
    expect(codeOf(() => sell({ discount: '' }))).toBe('INVALID_AMOUNT');
    expect(codeOf(() => sell({ discount: '0' }))).toBe('OK');
    expect(codeOf(() => sell({ discount: '0.0001' }))).toBe('DISCOUNT_NOT_ALLOWED');
    expect(codeOf(() => sell({ discount: '1' }, { actor: { ...ACTOR, canDiscount: true } }))).toBe(
      'OK',
    );
  });

  it('el descuento preautorizado de una cotización vale sin permiso; sin esa marca no', () => {
    expect(codeOf(() => sell({ discount: '1', discountPreapproved: true }))).toBe('OK');
    expect(codeOf(() => sell({ discount: '1', discountPreapproved: false }))).toBe(
      'DISCOUNT_NOT_ALLOWED',
    );
  });

  it('sin líneas no hay venta', () => {
    expect(
      codeOf(() =>
        priceSale({ lines: [], stock: [], policies: POLICIES, settings: SETTINGS, actor: ACTOR }),
      ),
    ).toBe('EMPTY_SALE');
  });
});

describe('cobro', () => {
  it('efectivo: exacto o con vuelto; menos, no. Otros métodos: solo el total exacto', () => {
    expect(settlePayment('100', { method: 'CASH', amount: '100' }).change).toBe('0.0000');
    expect(settlePayment('100', { method: 'CASH', amount: '120.50' }).change).toBe('20.5000');
    expect(codeOf(() => settlePayment('100', { method: 'CASH', amount: '99.9999' }))).toBe(
      'PAYMENT_INSUFFICIENT',
    );
    expect(settlePayment('100', { method: 'QR', amount: '100' }).change).toBe('0.0000');
    expect(codeOf(() => settlePayment('100', { method: 'QR', amount: '101' }))).toBe(
      'PAYMENT_INSUFFICIENT',
    );
    expect(codeOf(() => settlePayment('100', { method: 'CARD', amount: '99' }))).toBe(
      'PAYMENT_INSUFFICIENT',
    );
  });
});

describe('margen', () => {
  it('el mínimo de una categoría o producto sin referencia no se usa: cae al global', () => {
    const policies: MarginPolicy[] = [
      { level: 'CATEGORY', refId: null, minMargin: '0.9000' },
      { level: 'GLOBAL', refId: null, minMargin: '0.2000' },
    ];
    expect(resolveMinMargin({ id: 'x', categoryId: null }, policies)).toEqual({
      level: 'GLOBAL',
      minMargin: '0.2000',
    });
  });

  it('precio para un margen: costo cero o negativo se rechaza', () => {
    expect(
      codeOf(() => priceForMargin({ cost: money('0'), margin: money('0.2'), taxes: TAXES })),
    ).toBe('NET_NOT_POSITIVE');
    expect(
      priceForMargin({ cost: money('10'), margin: money('0.2'), taxes: TAXES }).toFixed(4),
    ).toBe('15.6250');
  });
});

describe('cotización', () => {
  const NOW = new Date('2026-12-01T12:00:00.000Z');
  const quote = (validUntil: Date, status: 'OPEN' | 'CONVERTED' = 'OPEN') => ({
    status,
    validUntil,
    lines: [{ productId: 'p1', quantity: 2, unitPrice: '50.0000', discount: '5.0000' }],
  });

  it('vale exactamente 15 días', () => {
    expect(QUOTE_VALIDITY_DAYS).toBe(15);
    const priced = priceQuote({
      lines: [{ product: product(), quantity: 1, discount: '0' }],
      taxes: TAXES,
      canDiscount: false,
      now: NOW,
    });
    expect(priced.validUntil.toISOString()).toBe('2026-12-16T12:00:00.000Z');
  });

  it('sin líneas no hay cotización', () => {
    expect(
      codeOf(() => priceQuote({ lines: [], taxes: TAXES, canDiscount: false, now: NOW })),
    ).toBe('EMPTY_SALE');
  });

  it('se convierte hasta el último instante de su vigencia, no un milisegundo después', () => {
    expect(codeOf(() => quoteToSaleLines(quote(NOW), [product()], NOW))).toBe('OK');
    expect(
      codeOf(() => quoteToSaleLines(quote(NOW), [product()], new Date(NOW.getTime() + 1))),
    ).toBe('QUOTE_EXPIRED');
    expect(codeOf(() => quoteToSaleLines(quote(NOW, 'CONVERTED'), [product()], NOW))).toBe(
      'QUOTE_NOT_OPEN',
    );
  });

  it('un producto que ya no existe se avisa; las líneas salen con descuento preautorizado y su precio', () => {
    expect(codeOf(() => quoteToSaleLines(quote(NOW), [], NOW))).toBe('PRODUCT_NOT_FOUND');
    const [line] = quoteToSaleLines(quote(NOW), [product()], NOW);
    expect(line).toMatchObject({
      quantity: 2,
      discount: '5.0000',
      unitPriceOverride: '50.0000',
      discountPreapproved: true,
    });
  });
});

describe('anulación y devolución', () => {
  const item = {
    id: 'i1',
    productId: 'p1',
    locationId: 'loc-1',
    quantity: 3,
    net: '100',
    unitCost: '10',
  };
  const sale = (returned: [string, number][] = []) => ({
    status: 'COMPLETED' as const,
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    items: [item],
    returnedByItem: new Map(returned),
  });

  it('una devolución en cero no impide anular; una real sí', () => {
    expect(codeOf(() => planVoid(sale([['i1', 0]]), { reason: 'error' }))).toBe('OK');
    expect(codeOf(() => planVoid(sale([['i1', 1]]), { reason: 'error' }))).toBe('SALE_HAS_RETURNS');
  });

  it('sin productos no hay devolución', () => {
    expect(codeOf(() => planReturn(sale(), { items: [], reason: 'x', locationId: 'loc-1' }))).toBe(
      'EMPTY_SALE',
    );
  });

  it('el reembolso se redondea a 4 decimales y las tres devoluciones suman el neto', () => {
    const request = (quantity: number) => ({
      items: [{ saleItemId: 'i1', quantity }],
      reason: 'cambio',
      locationId: 'loc-1',
    });
    const first = planReturn(sale(), request(1));
    const second = planReturn(sale([['i1', 1]]), request(1));
    const third = planReturn(sale([['i1', 2]]), request(1));
    expect([first, second, third].map((r) => r.refundTotal)).toEqual([
      '33.3333',
      '33.3334',
      '33.3333',
    ]);
    const sum = [first, second, third].reduce((acc, r) => acc.plus(r.refundTotal), money('0'));
    expect(sum.toFixed(4)).toBe('100.0000');
  });

  it('el mensaje distingue efectivo de los demás métodos', () => {
    const message = (method: 'CASH' | 'QR', amount: string) => {
      try {
        settlePayment('100', { method, amount });
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    };
    expect(message('CASH', '50')).toContain('menor que el total');
    expect(message('QR', '101')).toContain('total exacto');
  });
});
