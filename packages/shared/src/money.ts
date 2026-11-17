import { Decimal } from 'decimal.js';

// Módulo único de aritmética decimal (ADR-004): el dinero y los costos nunca pasan por `number`.
// Por ahora solo lo usa el importador para redondear el costo leído de Excel (Q-5).

const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });

// Número decimal en texto, con punto y exponente opcional, como lo escribe Excel en el XML.
const DECIMAL_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,4})?$/;

/** Mayor valor absoluto que entra en `numeric(18,6)` (ADR-004). */
const MAX_ABS = new Exact('1e12');

export interface DecimalInfo {
  readonly sign: -1 | 0 | 1;
  readonly isInteger: boolean;
  /** Dígitos de la parte entera del valor absoluto (0,5 tiene 1; 1234,5 tiene 4). */
  readonly integerDigits: number;
  /** El valor entero, sin decimales, si `isInteger`. */
  readonly integerText: string | null;
}

/** Analiza un decimal escrito como texto, sin pasar por `number`. `null` si no es un número. */
export function parseDecimal(text: string): DecimalInfo | null {
  if (!DECIMAL_TEXT.test(text)) return null;
  const value = new Exact(text);
  if (!value.isFinite()) return null;
  const integerPart = value.abs().trunc();
  return {
    sign: value.isZero() ? 0 : value.isNegative() ? -1 : 1,
    isInteger: value.isInteger(),
    integerDigits: integerPart.isZero() ? 1 : integerPart.toFixed(0).length,
    integerText: value.isInteger() ? value.toFixed(0) : null,
  };
}

/**
 * Redondea un decimal escrito como texto a `places` decimales, mitad al par.
 * Devuelve `null` si el texto no es un número o no entra en `numeric(18,6)`.
 */
export function roundDecimalHalfEven(text: string, places: number): string | null {
  if (!DECIMAL_TEXT.test(text)) return null;
  const value = new Exact(text);
  if (!value.isFinite() || value.abs().gte(MAX_ABS)) return null;
  return value.toDecimalPlaces(places, Decimal.ROUND_HALF_EVEN).toFixed(places);
}
