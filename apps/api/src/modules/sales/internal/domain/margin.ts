import { money, MoneyDecimal, type MoneyValue, toMoneyText } from '@sisrep/shared';
import { SaleRuleError } from './errors.js';
import type { MarginLevel, MarginPolicy, TaxRates } from './types.js';

// Única fórmula de margen de la API (ADR-015 §3), con el modelo de docs/decisiones-piloto.md:
//   margen = (neto − neto × IVA − neto × IT − costo neto) ÷ neto
// El costo que llega ya es neto (sin crédito fiscal): lo calcula el inventario al valorizar.
export function lineMargin(input: {
  net: MoneyValue;
  cost: MoneyValue;
  taxes: TaxRates;
}): MoneyValue {
  const { net, cost, taxes } = input;
  if (!net.gt(0)) {
    throw new SaleRuleError('NET_NOT_POSITIVE', 'El importe de la línea debe ser mayor que cero.');
  }
  const charges = net.mul(chargeRate(taxes));
  return net.minus(charges).minus(cost).div(net);
}

/** Cargas sobre la venta como fracción del neto: IVA + IT (D-04: 0,16). */
function chargeRate(taxes: TaxRates): MoneyValue {
  return money(taxes.iva).plus(money(taxes.it));
}

/**
 * Precio que deja exactamente `margin` con `cost`: la misma fórmula de lineMargin despejada,
 *   precio = costo ÷ (1 − IVA − IT − margen)
 * con 4 decimales, redondeado HACIA ARRIBA: así el margen del precio que se guarda nunca queda por
 * debajo del pedido (con mitad hacia arriba podría quedar una diezmilésima abajo y chocar con el
 * mínimo). El margen que se muestra después se calcula con lineMargin sobre este precio.
 */
export function priceForMargin(input: {
  cost: MoneyValue;
  margin: MoneyValue;
  taxes: TaxRates;
}): MoneyValue {
  const { cost, margin, taxes } = input;
  const left = new MoneyDecimal(1).minus(chargeRate(taxes)).minus(margin);
  if (!left.gt(0)) {
    throw new SaleRuleError(
      'MARGIN_UNREACHABLE',
      `Con IVA e IT (${toMoneyText(chargeRate(taxes))} del precio) el margen tiene que ser menor que ${toMoneyText(left.plus(margin))}: ningún precio deja ese margen.`,
    );
  }
  if (!cost.gt(0)) {
    throw new SaleRuleError('NET_NOT_POSITIVE', 'El costo unitario debe ser mayor que cero.');
  }
  return cost.div(left).toDecimalPlaces(4, MoneyDecimal.ROUND_UP);
}

export function taxesOf(net: MoneyValue, taxes: TaxRates): { iva: string; it: string } {
  return {
    iva: toMoneyText(net.mul(money(taxes.iva))),
    it: toMoneyText(net.mul(money(taxes.it))),
  };
}

// Precedencia por especificidad: producto > categoría > global (ADR-017 §1; el orden es [SUPUESTO]
// según la decisión 9). Sin GLOBAL no hay mínimo: se rechaza en lugar de suponer uno.
const PRECEDENCE: readonly MarginLevel[] = ['PRODUCT', 'CATEGORY', 'GLOBAL'];

export function resolveMinMargin(
  product: { id: string; categoryId: string | null },
  policies: readonly MarginPolicy[],
): { level: MarginLevel; minMargin: string } {
  const refOf: Record<MarginLevel, string | null> = {
    PRODUCT: product.id,
    CATEGORY: product.categoryId,
    GLOBAL: null,
  };
  for (const level of PRECEDENCE) {
    const ref = refOf[level];
    if (level !== 'GLOBAL' && ref === null) continue;
    const match = policies.find((p) => p.level === level && p.refId === ref);
    if (match) return { level, minMargin: toMoneyText(money(match.minMargin)) };
  }
  throw new SaleRuleError(
    'MARGIN_POLICY_MISSING',
    'No hay un margen mínimo global configurado: el administrador debe definirlo antes de vender.',
  );
}
