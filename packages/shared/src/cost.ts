import { Decimal } from 'decimal.js';

// Costo real y costo promedio ponderado (ADR-004). Todo entra y sale como texto y se opera con
// decimal.js, nunca con `number`. Funciones puras: sin base de datos ni endpoints.

// Precisión de sobra para los cálculos intermedios; el redondeo explícito va solo al final.
const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });

/** Importe en BOB, no negativo, hasta centavos. */
const AMOUNT = /^\d+(\.\d{1,2})?$/;
/** Decimal no negativo con punto, sin exponente ni separador de miles. */
const NON_NEGATIVE = /^\d+(\.\d+)?$/;
/** Unitarios y promedio: numeric(18,6), half-up [SUPUESTO: ADR-004 solo dice "a 6 decimales"]. */
const UNIT_COST_PLACES = 6;

export type AllocationMethod = 'VALUE' | 'UNITS' | 'WEIGHT';

export interface AllocationLine {
  /** Costo de la línea en BOB. */
  readonly value: string;
  readonly quantity: string;
  /** Peso total de la línea; obligatorio solo para el prorrateo por peso. */
  readonly weight?: string;
}

export class CostInputError extends Error {
  override name = 'CostInputError';
}

const BASIS: Record<
  AllocationMethod,
  { name: string; of: (line: AllocationLine) => string | undefined }
> = {
  VALUE: { name: 'el valor', of: (line) => line.value },
  UNITS: { name: 'la cantidad', of: (line) => line.quantity },
  WEIGHT: { name: 'el peso', of: (line) => line.weight },
};

function nonNegative(text: string | undefined, what: string): Decimal {
  if (text === undefined || !NON_NEGATIVE.test(text)) {
    throw new CostInputError(
      `${what} debe ser un número no negativo con punto decimal; se recibió «${text ?? ''}».`,
    );
  }
  return new Exact(text);
}

function positive(text: string, what: string): Decimal {
  const value = nonNegative(text, what);
  if (value.isZero()) throw new CostInputError(`${what} debe ser mayor que cero.`);
  return value;
}

const toUnitCost = (value: Decimal): string =>
  value.toDecimalPlaces(UNIT_COST_PLACES, Decimal.ROUND_HALF_UP).toFixed(UNIT_COST_PLACES);

/**
 * Reparte un costo adicional (flete, aduana…) entre las líneas, al centavo, por el método del
 * mayor resto (ADR-004): la parte exacta de cada línea se trunca a centavos y los centavos que
 * sobran van a las líneas con mayor resto; si hay empate, a la que va primero. La suma de las
 * partes es siempre igual al total.
 */
export function allocateAdditionalCost(
  total: string,
  lines: readonly AllocationLine[],
  method: AllocationMethod,
): string[] {
  if (!AMOUNT.test(total)) {
    throw new CostInputError(
      `El total debe ser un importe no negativo con hasta 2 decimales; se recibió «${total}».`,
    );
  }
  const basis = BASIS[method];
  const bases = lines.map((line, index) =>
    nonNegative(basis.of(line), `${basis.name} de la línea ${index + 1}`),
  );
  const sum = bases.reduce((acc, value) => acc.plus(value), new Exact(0));
  // Sin líneas, la suma también es cero.
  if (sum.isZero()) {
    throw new CostInputError(`No hay líneas, o la suma de ${basis.name} de las líneas es cero.`);
  }

  const cents = new Exact(total).times(100);
  const exact = bases.map((value) => cents.times(value).div(sum));
  const shares = exact.map((value) => value.floor());
  const assigned = shares.reduce((acc, value) => acc.plus(value), new Exact(0));
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value.minus(shares[index]!) }))
    .sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (let k = 0; cents.minus(assigned).gt(k); k++) {
    const { index } = byRemainder[k]!;
    shares[index] = shares[index]!.plus(1);
  }
  return shares.map((value) => value.div(100).toFixed(2));
}

/** (costo de la línea + prorrateo de la línea) / cantidad, a 6 decimales (ADR-004). */
export function proratedUnitCost(lineValue: string, allocated: string, quantity: string): string {
  const value = nonNegative(lineValue, 'El valor de la línea');
  const share = nonNegative(allocated, 'El prorrateo de la línea');
  return toUnitCost(value.plus(share).div(positive(quantity, 'La cantidad')));
}

/**
 * Costo promedio ponderado tras una entrada (ADR-004, D-8 del dueño):
 * (saldo × promedio + entrada × costo de entrada) / (saldo + entrada), a 6 decimales.
 */
export function weightedAverageCost(
  stockQuantity: string,
  averageCost: string,
  incomingQuantity: string,
  incomingCost: string,
): string {
  const stock = nonNegative(stockQuantity, 'El saldo');
  const average = nonNegative(averageCost, 'El costo promedio');
  const incoming = positive(incomingQuantity, 'La cantidad que entra');
  const cost = nonNegative(incomingCost, 'El costo de la entrada');
  return toUnitCost(stock.times(average).plus(incoming.times(cost)).div(stock.plus(incoming)));
}
