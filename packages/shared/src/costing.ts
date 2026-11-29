import { Decimal } from 'decimal.js';

// Costeo de compras e inventario (HITO "Inventario y compras"). Todo entra y sale como texto y se
// opera con decimal.js, nunca con `number` (ADR-004). Reglas de ADR-004 (C-4 y C-5 resueltas el
// 2026-11-17, docs/decisiones-piloto.md):
// - Los costos adicionales se reparten con el método del mayor resto: la parte exacta de cada línea
//   se trunca al centavo y los centavos que faltan van, de a uno, a las líneas con mayor resto; con
//   empate, a la primera. Ningún importe del reparto se redondea.
// - Costo unitario real y costo promedio: 4 decimales, mitad hacia arriba.

const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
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

const CENT = new Exact('0.01');

const round = (value: Dec, places: number): string =>
  value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);

const lineValue = (line: CostLine): Dec => new Exact(line.quantity).times(line.unitCost);

/**
 * Método del mayor resto (ADR-004): parte exacta de cada línea, truncada al centavo. Los centavos que
 * faltan para llegar al importe van, de a uno, a las líneas con mayor resto; con empate, a la primera.
 */
function largestRemainder(amount: Dec, bases: readonly Dec[], sum: Dec): Dec[] {
  const exact = bases.map((base) => amount.times(base).div(sum));
  const shares = exact.map((value) => value.toDecimalPlaces(AMOUNT_DECIMALS, Decimal.ROUND_DOWN));
  const assigned = shares.reduce((acc, share) => acc.plus(share), new Exact(0));
  // Cuántos centavos faltan: un entero chico (menor que la cantidad de líneas), no un importe.
  const missingCents = amount.minus(assigned).div(CENT).toNumber();
  const order = exact
    .map((value, index) => ({ index, remainder: value.minus(shares[index]!) }))
    .sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (let i = 0; i < missingCents; i++) {
    const { index } = order[i]!;
    shares[index] = shares[index]!.plus(CENT);
  }
  return shares;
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
  for (const extra of extras) {
    const amount = new Exact(extra.amount);
    if (amount.isNegative() || !amount.mod(CENT).isZero()) {
      throw new Error('El costo adicional tiene que ser un importe positivo, en centavos.');
    }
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
    largestRemainder(amount, bases, sum).forEach(
      (share, i) => (totals[i] = totals[i]!.plus(share)),
    );
  }
  return totals.map((total) => total.toFixed(AMOUNT_DECIMALS));
}

/** Un decimal de la base (numeric) con exactamente `places` decimales, mitad hacia arriba. */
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

/**
 * Promedio tras anular una entrada [SUPUESTO IC-11]: se retira la cantidad a su costo original,
 * (saldo × promedio − cantidad × costo) / (saldo − cantidad), con 4 decimales. No intenta volver al
 * promedio histórico: si hubo movimientos en el medio, este es el que mantiene el valor del
 * inventario igual a lo que dice el kardex. Con saldo restante 0 el promedio no cambia. Si el
 * resultado fuera negativo (parte de lo anulado ya salió a un promedio menor) devuelve `null`: no
 * hay un promedio válido y quien llama rechaza la anulación.
 */
export function averageAfterReversal(
  position: StockPosition,
  quantity: string,
  unitCost: string,
): string | null {
  const stock = new Exact(position.stock);
  const outgoing = new Exact(quantity);
  const remaining = stock.minus(outgoing);
  if (remaining.lte(0) || position.average === null) return position.average;
  const value = stock.times(position.average).minus(outgoing.times(unitCost));
  if (value.isNegative()) return null;
  return round(value.div(remaining), UNIT_COST_DECIMALS);
}
