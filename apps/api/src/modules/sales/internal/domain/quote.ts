import { money, toMoneyText } from '@sisrep/shared';
import { SaleRuleError } from './errors.js';
import { taxesOf } from './margin.js';
import {
  assertNoDuplicates,
  assertQuantity,
  assertSellable,
  lineAmounts,
  sumTotals,
  type SaleLineInput,
} from './sale.js';
import type { SaleProduct, TaxRates } from './types.js';

// Vigencia de una cotización [SUPUESTO: 15 días corridos; el dueño no la definió].
export const QUOTE_VALIDITY_DAYS = 15;

export interface QuoteLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: string;
  gross: string;
  discount: string;
  net: string;
  iva: string;
  it: string;
}

export interface PricedQuote {
  lines: QuoteLine[];
  totals: { gross: string; discount: string; total: string; iva: string; it: string };
  ivaRate: string;
  itRate: string;
  validUntil: Date;
}

// Una cotización no reserva stock ni muestra costos (decisión 5): solo precio aprobado, descuento y
// cargas, en BOB.
export function priceQuote(input: {
  lines: readonly { product: SaleProduct; quantity: number; discount: string }[];
  taxes: TaxRates;
  canDiscount: boolean;
  now: Date;
}): PricedQuote {
  if (input.lines.length === 0) {
    throw new SaleRuleError('EMPTY_SALE', 'La cotización no tiene productos.');
  }
  assertNoDuplicates(input.lines.map((l) => l.product.id));
  const lines = input.lines.map((line): QuoteLine => {
    assertQuantity(line.quantity);
    const unitPrice = assertSellable(line.product);
    const { gross, discount, net } = lineAmounts({
      unitPrice,
      quantity: line.quantity,
      discountText: line.discount,
      canDiscount: input.canDiscount,
    });
    return {
      productId: line.product.id,
      sku: line.product.sku,
      name: line.product.name,
      quantity: line.quantity,
      unitPrice: toMoneyText(unitPrice),
      gross: toMoneyText(gross),
      discount: toMoneyText(discount),
      net: toMoneyText(net),
      ...taxesOf(net, input.taxes),
    };
  });
  return {
    lines,
    totals: sumTotals(lines),
    ivaRate: toMoneyText(money(input.taxes.iva)),
    itRate: toMoneyText(money(input.taxes.it)),
    validUntil: new Date(input.now.getTime() + QUOTE_VALIDITY_DAYS * 24 * 60 * 60 * 1000),
  };
}

export interface StoredQuote {
  status: 'OPEN' | 'CONVERTED';
  validUntil: Date;
  lines: readonly Pick<QuoteLine, 'productId' | 'quantity' | 'unitPrice' | 'discount'>[];
}

// Convertir una cotización vigente en venta: se respetan su precio y su descuento (ya autorizado al
// cotizar) [SUPUESTO]; el stock, el costo y el margen se calculan al momento de vender.
export function quoteToSaleLines(
  quote: StoredQuote,
  products: readonly SaleProduct[],
  now: Date,
): SaleLineInput[] {
  if (quote.status !== 'OPEN') {
    throw new SaleRuleError('QUOTE_NOT_OPEN', 'La cotización ya se convirtió en venta.');
  }
  if (now.getTime() > quote.validUntil.getTime()) {
    throw new SaleRuleError(
      'QUOTE_EXPIRED',
      'La cotización venció: haga una nueva con los precios vigentes.',
    );
  }
  return quote.lines.map((line) => {
    const product = products.find((p) => p.id === line.productId);
    if (!product) {
      throw new SaleRuleError('PRODUCT_NOT_FOUND', 'Un producto de la cotización ya no existe.');
    }
    return {
      product,
      quantity: line.quantity,
      discount: line.discount,
      unitPriceOverride: line.unitPrice,
      discountPreapproved: true,
    };
  });
}
