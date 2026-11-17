import { Decimal } from 'decimal.js';

// Módulo único de aritmética decimal (ADR-004): el dinero y los costos nunca pasan por `number`.
// Por ahora solo lo usa el importador para redondear el costo leído de Excel (Q-5).

const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });

// Número decimal en texto, con punto y exponente opcional, como lo escribe Excel en el XML.
const DECIMAL_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,4})?$/;

/** Mayor valor absoluto que entra en `numeric(18,6)` (ADR-004). */
const MAX_ABS = new Exact('1e12');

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
