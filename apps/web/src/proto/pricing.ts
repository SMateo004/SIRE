import type { Product } from './data';

// SUPUESTO de prototipo: lectura A de D-04, pendiente de que la confirme el contador. En el sistema
// real esta fórmula vive en el servicio de precios del backend, nunca en el frontend.
export const TAX_BP = 1600;
export const GLOBAL_MIN_MARGIN_BP = 2000;
const CATEGORY_MIN_MARGIN_BP: Record<string, number> = { Frenos: 2500, Suspensión: 2500 };

export type MarginLevel = 'producto' | 'categoría' | 'global';

// Producto > categoría > global.
export function minMargin(product: Product): { bp: number; level: MarginLevel } {
  if (product.minMarginBp !== undefined) return { bp: product.minMarginBp, level: 'producto' };
  const category = CATEGORY_MIN_MARGIN_BP[product.category];
  if (category !== undefined) return { bp: category, level: 'categoría' };
  return { bp: GLOBAL_MIN_MARGIN_BP, level: 'global' };
}

const net = (priceCents: number) => (priceCents * (10000 - TAX_BP)) / 10000;

export function marginPercent(priceCents: number, costCents: number): number {
  if (priceCents <= 0) return Number.NEGATIVE_INFINITY;
  return ((net(priceCents) - costCents) / priceCents) * 100;
}

// Con enteros: el dinero no pasa por decimales binarios para decidir la alerta.
export function isBelowMinimum(priceCents: number, costCents: number, minBp: number): boolean {
  if (priceCents <= 0) return true;
  return priceCents * (10000 - TAX_BP) - costCents * 10000 < minBp * priceCents;
}

const amount = new Intl.NumberFormat('es-BO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const percent = new Intl.NumberFormat('es-BO', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export const formatAmount = (cents: number) => amount.format(cents / 100);
export const formatPercent = (value: number) =>
  Number.isFinite(value) ? `${percent.format(value)} %` : '—';
export const formatBp = (bp: number) => `${percent.format(bp / 100)} %`;

export function marginCalculation(priceCents: number, costCents: number): string {
  const factor = amount.format((10000 - TAX_BP) / 10000);
  return `(${formatAmount(priceCents)} × ${factor} − ${formatAmount(costCents)}) ÷ ${formatAmount(priceCents)}`;
}

// Reparte un total entre pesos enteros, al centavo: lo que sobra va a las partes con mayor resto.
export function prorate(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => 0);
  const parts = weights.map((w, index) => {
    const exact = (totalCents * w) / sum;
    return { index, cents: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = totalCents - parts.reduce((a, p) => a + p.cents, 0);
  for (const part of [...parts].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    part.cents += 1;
    left -= 1;
  }
  return parts.map((p) => p.cents);
}
