import { addDecimals, AMOUNT_DECIMALS, formatDecimal } from '@sisrep/shared';
import { moneyInput, percentToRate, previewRealCosts } from '../../counter/rules';

// Reglas del alta guiada que la pantalla aplica antes de llamar a la API. La API vuelve a exigir
// lo mismo (POST /productos/alta-guiada): la web no es la única barrera. El margen y el precio no
// se calculan aquí: los da la API con la fórmula de la venta.

export type PriceMode = 'MARGIN' | 'PRICE';

export interface GuidedDraft {
  name: string;
  /** Código de zona elegido de la lista, o el escrito para una zona nueva. */
  location: string;
  quantity: string;
  purchaseCost: string;
  freight: string;
  customs: string;
  other: string;
  mode: PriceMode;
  targetMargin: string;
  price: string;
}

/** Cantidad entera mayor que 0, como la pide la API. */
export function quantityInput(text: string): string | null {
  const clean = text.trim();
  return /^\d{1,11}$/.test(clean) && !/^0+$/.test(clean) ? clean.replace(/^0+(?=\d)/, '') : null;
}

/**
 * Flete, aduana u otros: vacío es 0; si no, un importe con hasta 2 decimales (centavos, como los
 * costos adicionales de una compra). Null si no es válido.
 */
export function extraInput(text: string): string | null {
  const clean = text.trim().replace(/\s/g, '');
  if (clean === '') return '0';
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  return /^\d{1,12}(\.\d{1,2})?$/.test(normalized) ? normalized.replace(/^0+(?=\d)/, '') : null;
}

/** Porcentaje escrito con coma o punto ("21,56") → tasa de la API ("0.2156"), o null. */
export function percentInput(text: string): string | null {
  return percentToRate(text.trim().replace(',', '.'));
}

/** Costo de compra: mayor que 0 con hasta 4 decimales. */
export const purchaseCostInput = moneyInput;

/** Lo que falta para crear, con el nombre que ve la persona; vacío si está todo. */
export function missingFields(draft: GuidedDraft): string[] {
  const missing: string[] = [];
  if (draft.name.trim() === '') missing.push('Nombre');
  if (draft.location.trim() === '') missing.push('Ubicación');
  if (quantityInput(draft.quantity) === null) missing.push('Cantidad inicial');
  if (purchaseCostInput(draft.purchaseCost) === null) missing.push('Precio de compra unitario');
  const extras = [
    ['Flete', draft.freight],
    ['Aduana', draft.customs],
    ['Otros costos', draft.other],
  ] as const;
  for (const [label, value] of extras) {
    if (extraInput(value) === null) missing.push(`${label} (hasta 2 decimales)`);
  }
  if (
    draft.mode === 'PRICE'
      ? moneyInput(draft.price) === null
      : percentInput(draft.targetMargin) === null
  ) {
    missing.push('Precio final');
  }
  return missing;
}

export interface LocalCost {
  purchaseCost: string;
  quantity: string;
  extrasTotal: string;
  unitCost: string;
}

/**
 * Costo unitario para mostrarlo mientras se escribe: el mismo prorrateo de las compras
 * (previewRealCosts → packages/shared/costing.ts), una sola línea. Null si falta un dato.
 */
export function localUnitCost(draft: GuidedDraft): LocalCost | null {
  const quantity = quantityInput(draft.quantity);
  const purchaseCost = purchaseCostInput(draft.purchaseCost);
  const extras = [draft.freight, draft.customs, draft.other].map(extraInput);
  if (quantity === null || purchaseCost === null || extras.some((e) => e === null)) return null;
  const amounts = (extras as string[]).filter((amount) => !/^0+(\.0+)?$/.test(amount));
  const costs = previewRealCosts(
    [{ quantity, unitCost: purchaseCost }],
    amounts.map((amount) => ({ amount, allocation: 'BY_VALUE' as const })),
  );
  if (!costs) return null;
  const total = amounts.reduce((sum, amount) => addDecimals(sum, amount), '0');
  return {
    purchaseCost,
    quantity,
    extrasTotal: formatDecimal(total, AMOUNT_DECIMALS),
    unitCost: costs[0]!,
  };
}
