import { money, type MoneyValue, toMoneyText } from '@sisrep/shared';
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
  const charges = net.mul(money(taxes.iva)).plus(net.mul(money(taxes.it)));
  return net.minus(charges).minus(cost).div(net);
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
