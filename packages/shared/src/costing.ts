import { Decimal } from 'decimal.js';

// Costeo de compras e inventario (HITO "Inventario y compras"). Todo entra y sale como texto y se
// opera con decimal.js, nunca con `number` (ADR-004). Reglas [SUPUESTO del responsable, 2026-11-17]:
// - Los costos adicionales se reparten al centavo, mitad al par. El residuo del redondeo va al ítem de
//   mayor valor (cantidad × costo unitario); con empate, al primero. Reemplaza, para este hito, el
//   "mayor resto" de ADR-004 (ver docs/decisiones-piloto.md).
// - Costo unitario real y costo promedio: 4 decimales, mitad al par (como el costo importado, Q-5).

const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });
type Dec = InstanceType<typeof Exact>;

export const UNIT_COST_DECIMALS = 4;
export const AMOUNT_DECIMALS = 2;

export type AllocationMethod = 'BY_VALUE' | 'BY_UNIT';

export interface CostLine {
  readonly quantity: string;
  readonly unitCost: string;
}

export interface ExtraCost {
  readonly amount: string;
  readonly method: AllocationMethod;
}

const round = (value: Dec, places: number): string =>
  value.toDecimalPlaces(places, Decimal.ROUND_HALF_EVEN).toFixed(places);

const lineValue = (line: CostLine): Dec => new Exact(line.quantity).times(line.unitCost);

/** Índice del ítem de mayor valor; con empate, el primero. */
function largestValueIndex(lines: readonly CostLine[]): number {
  let best = 0;
  for (let i = 1; i < lines.length; i++) {
    if (lineValue(lines[i]!).gt(lineValue(lines[best]!))) best = i;
  }
  return best;
}

/**
 * Reparte cada costo adicional entre las líneas, al centavo, y devuelve el total prorrateado de cada
 * línea con 2 decimales. La suma es exactamente la suma de los costos adicionales.
 */
export function allocateExtraCosts(
  lines: readonly CostLine[],
  extras: readonly ExtraCost[],
): string[] {
  if (lines.length === 0) throw new Error('No hay líneas entre las que repartir.');
  const totals = lines.map(() => new Exact(0));
  const target = largestValueIndex(lines);
  for (const extra of extras) {
    const amount = new Exact(extra.amount);
    const bases = lines.map((line) =>
      extra.method === 'BY_VALUE' ? lineValue(line) : new Exact(line.quantity),
    );
    const sum = bases.reduce((acc, base) => acc.plus(base), new Exact(0));
    if (sum.isZero()) {
      throw new Error(
        extra.method === 'BY_VALUE'
          ? 'No se puede repartir por valor: el valor total de la compra es 0.'
          : 'No se puede repartir por unidad: la cantidad total es 0.',
      );
    }
    const shares = bases.map((base) =>
      amount.times(base).div(sum).toDecimalPlaces(AMOUNT_DECIMALS, Decimal.ROUND_HALF_EVEN),
    );
    const residue = amount.minus(shares.reduce((acc, share) => acc.plus(share), new Exact(0)));
    shares[target] = shares[target]!.plus(residue);
    if (shares[target].isNegative()) {
      throw new Error('El residuo del redondeo deja negativo el prorrateo de una línea.');
    }
    shares.forEach((share, i) => (totals[i] = totals[i]!.plus(share)));
  }
  return totals.map((total) => total.toFixed(AMOUNT_DECIMALS));
}

/** Un decimal de la base (numeric) con exactamente `places` decimales, mitad al par si sobran. */
export function formatDecimal(text: string, places: number): string {
  return round(new Exact(text), places);
}

/** Suma exacta de dos decimales escritos como texto (saldos y cantidades). */
export function addDecimals(a: string, b: string): string {
  return new Exact(a).plus(b).toFixed();
}

/** (valor de la línea + prorrateo) / cantidad, con 4 decimales. */
export function realUnitCosts(lines: readonly CostLine[], allocated: readonly string[]): string[] {
  return lines.map((line, i) =>
    round(
      lineValue(line)
        .plus(allocated[i] ?? '0')
        .div(line.quantity),
      UNIT_COST_DECIMALS,
    ),
  );
}

export interface StockPosition {
  /** Saldo antes de la entrada. */
  readonly stock: string;
  /** Promedio vigente, o `null` si el producto nunca tuvo costo en la sucursal. */
  readonly average: string | null;
}

/**
 * Promedio ponderado tras una entrada: (saldo × promedio + cantidad × costo) / (saldo + cantidad),
 * con 4 decimales. Con saldo 0 (o sin promedio previo) arranca en el costo de la entrada.
 */
export function weightedAverageCost(
  position: StockPosition,
  quantity: string,
  unitCost: string,
): string {
  const stock = new Exact(position.stock);
  const incoming = new Exact(quantity);
  if (stock.lte(0) || position.average === null)
    return round(new Exact(unitCost), UNIT_COST_DECIMALS);
  const total = stock.times(position.average).plus(incoming.times(unitCost));
  return round(total.div(stock.plus(incoming)), UNIT_COST_DECIMALS);
}
