import { money, MoneyDecimal, type MoneyValue, parseMoney, toMoneyText } from '@sisrep/shared';
import { SaleRuleError } from './errors.js';
import { lineMargin, resolveMinMargin, taxesOf } from './margin.js';
import type {
  MarginLevel,
  MarginPolicy,
  SaleActorCapabilities,
  SaleProduct,
  SaleSettings,
  StockLine,
  StockMovementRequest,
} from './types.js';

export const MAX_QUANTITY = 100_000;

export interface SaleLineInput {
  product: SaleProduct;
  quantity: number;
  discount: string;
  // Al convertir una cotización vigente se respeta su precio y su descuento ya autorizado [SUPUESTO].
  unitPriceOverride?: string;
  discountPreapproved?: boolean;
}

export interface PriceSaleInput {
  lines: readonly SaleLineInput[];
  stock: readonly StockLine[];
  policies: readonly MarginPolicy[];
  settings: SaleSettings;
  actor: SaleActorCapabilities;
  authorization?: { reason: string };
}

export interface PricedSaleLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  locationId: string;
  unitPrice: string;
  gross: string;
  discount: string;
  net: string;
  unitCost: string;
  cost: string;
  ivaRate: string;
  itRate: string;
  iva: string;
  it: string;
  margin: string;
  minMargin: string;
  minMarginLevel: MarginLevel;
  belowMinimum: boolean;
}

export interface PricedSale {
  lines: PricedSaleLine[];
  totals: { gross: string; discount: string; total: string; iva: string; it: string };
  belowMinimum: boolean;
  authorization: { reason: string } | null;
  movements: StockMovementRequest[];
}

export function assertQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    throw new SaleRuleError(
      'INVALID_QUANTITY',
      `La cantidad debe ser un número entero entre 1 y ${MAX_QUANTITY}.`,
    );
  }
}

export function amount(text: string, field: string): MoneyValue {
  const value = parseMoney(text);
  if (!value) {
    throw new SaleRuleError(
      'INVALID_AMOUNT',
      `${field}: escriba un importe con punto decimal y hasta 4 decimales.`,
    );
  }
  return value;
}

export function assertSellable(product: SaleProduct): MoneyValue {
  if (product.status !== 'ACTIVE' || product.priceStatus !== 'SELLABLE' || product.price === null) {
    throw new SaleRuleError(
      'PRODUCT_NOT_SELLABLE',
      `${product.name} (${product.sku}) no se puede vender: su precio todavía no está aprobado o está descontinuado.`,
    );
  }
  return money(product.price);
}

export function assertNoDuplicates(productIds: readonly string[]): void {
  if (new Set(productIds).size !== productIds.length) {
    throw new SaleRuleError(
      'DUPLICATE_PRODUCT',
      'Un producto aparece dos veces: sume las cantidades en una sola línea.',
    );
  }
}

// Bruto, descuento y neto de una línea. Lo comparten la venta y la cotización.
export function lineAmounts(input: {
  unitPrice: MoneyValue;
  quantity: number;
  discountText: string;
  canDiscount: boolean;
}): { gross: MoneyValue; discount: MoneyValue; net: MoneyValue } {
  const gross = input.unitPrice.mul(input.quantity);
  const discount = amount(input.discountText, 'Descuento');
  if (discount.gt(0) && !input.canDiscount) {
    throw new SaleRuleError('DISCOUNT_NOT_ALLOWED', 'No tiene permiso para aplicar descuentos.');
  }
  if (discount.gte(gross)) {
    throw new SaleRuleError(
      'DISCOUNT_TOO_LARGE',
      'El descuento no puede ser igual ni mayor que el importe de la línea.',
    );
  }
  return { gross, discount, net: gross.minus(discount) };
}

function stockFor(product: SaleProduct, quantity: number, stock: readonly StockLine[]) {
  const line = stock.find((s) => s.productId === product.id);
  if (!line || line.locationId === null) {
    throw new SaleRuleError(
      'PRODUCT_NOT_STOCKED',
      `${product.name} (${product.sku}) no tiene ubicación en esta sucursal.`,
    );
  }
  if (line.unitCost === null) {
    throw new SaleRuleError(
      'COST_UNKNOWN',
      `${product.name} (${product.sku}) no tiene costo registrado: sin costo no se puede calcular el margen.`,
    );
  }
  if (line.available < quantity) {
    throw new SaleRuleError(
      'INSUFFICIENT_STOCK',
      `Stock insuficiente de ${product.name} (${product.sku}): hay ${line.available} y pidió ${quantity}.`,
    );
  }
  return { locationId: line.locationId, unitCost: money(line.unitCost) };
}

// Valoriza la venta completa o falla entera: nunca deja una venta parcial (FLUJOS F7).
export function priceSale(input: PriceSaleInput): PricedSale {
  if (input.lines.length === 0) {
    throw new SaleRuleError('EMPTY_SALE', 'La venta no tiene productos.');
  }
  assertNoDuplicates(input.lines.map((l) => l.product.id));

  const lines = input.lines.map((line): PricedSaleLine => {
    assertQuantity(line.quantity);
    const approved = assertSellable(line.product);
    const unitPrice =
      line.unitPriceOverride === undefined
        ? approved
        : amount(line.unitPriceOverride, 'Precio unitario');
    const { gross, discount, net } = lineAmounts({
      unitPrice,
      quantity: line.quantity,
      discountText: line.discount,
      canDiscount: input.actor.canDiscount || line.discountPreapproved === true,
    });
    const { locationId, unitCost } = stockFor(line.product, line.quantity, input.stock);
    const cost = unitCost.mul(line.quantity);
    const margin = lineMargin({ net, cost, taxes: input.settings.taxes });
    const minimum = resolveMinMargin(line.product, input.policies);
    const taxes = taxesOf(net, input.settings.taxes);
    return {
      productId: line.product.id,
      sku: line.product.sku,
      name: line.product.name,
      quantity: line.quantity,
      locationId,
      unitPrice: toMoneyText(unitPrice),
      gross: toMoneyText(gross),
      discount: toMoneyText(discount),
      net: toMoneyText(net),
      unitCost: toMoneyText(unitCost),
      cost: toMoneyText(cost),
      ivaRate: toMoneyText(money(input.settings.taxes.iva)),
      itRate: toMoneyText(money(input.settings.taxes.it)),
      iva: taxes.iva,
      it: taxes.it,
      margin: toMoneyText(margin),
      minMargin: minimum.minMargin,
      minMarginLevel: minimum.level,
      // Con el valor exacto: un margen de 0,199999 se muestra como 0,2000 pero está bajo el 20 %.
      belowMinimum: margin.lt(money(minimum.minMargin)),
    };
  });

  const belowMinimum = lines.some((l) => l.belowMinimum);
  return {
    lines,
    totals: sumTotals(lines),
    belowMinimum,
    authorization: authorizationFor(belowMinimum, input),
    movements: lines.map((l) => ({
      productId: l.productId,
      locationId: l.locationId,
      quantity: -l.quantity,
      unitCost: l.unitCost,
      type: 'SALE' as const,
    })),
  };
}

// Interruptor encendido: bajo el mínimo exige venta.bajo_margen y motivo. Apagado: solo alerta.
function authorizationFor(belowMinimum: boolean, input: PriceSaleInput): { reason: string } | null {
  if (!belowMinimum || !input.settings.belowMarginRequiresAuthorization) return null;
  if (!input.actor.canAuthorizeBelowMargin) {
    throw new SaleRuleError(
      'BELOW_MARGIN_AUTHORIZATION_REQUIRED',
      'La venta queda bajo el margen mínimo: necesita la autorización de un usuario con permiso de venta bajo margen.',
    );
  }
  const reason = input.authorization?.reason.trim() ?? '';
  if (reason === '') {
    throw new SaleRuleError(
      'BELOW_MARGIN_REASON_REQUIRED',
      'Escriba el motivo de la venta bajo el margen mínimo.',
    );
  }
  return { reason };
}

export function sumTotals(
  lines: readonly { gross: string; discount: string; net: string; iva: string; it: string }[],
): PricedSale['totals'] {
  const sum = (pick: (l: (typeof lines)[number]) => string) =>
    toMoneyText(lines.reduce((acc, l) => acc.plus(money(pick(l))), new MoneyDecimal(0)));
  return {
    gross: sum((l) => l.gross),
    discount: sum((l) => l.discount),
    total: sum((l) => l.net),
    iva: sum((l) => l.iva),
    it: sum((l) => l.it),
  };
}

export const PAYMENT_METHODS = ['CASH', 'QR', 'TRANSFER', 'CARD'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// Un solo pago por venta, en BOB [SUPUESTO; lista de métodos de FLUJOS F7]. El vuelto solo en efectivo.
export function settlePayment(
  total: string,
  payment: { method: PaymentMethod; amount: string },
): { method: PaymentMethod; amount: string; change: string } {
  const paid = amount(payment.amount, 'Importe cobrado');
  const due = money(total);
  if (paid.lt(due) || (payment.method !== 'CASH' && !paid.eq(due))) {
    throw new SaleRuleError(
      'PAYMENT_INSUFFICIENT',
      payment.method === 'CASH'
        ? 'El importe cobrado es menor que el total.'
        : 'Con QR, transferencia o tarjeta se cobra el total exacto.',
    );
  }
  return {
    method: payment.method,
    amount: toMoneyText(paid),
    change: toMoneyText(paid.minus(due)),
  };
}
