import { Decimal } from 'decimal.js';

// Módulo único de aritmética decimal (ADR-004): el dinero y los costos nunca pasan por `number`.
// Por ahora solo lo usa el importador para redondear el costo leído de Excel (Q-5).

const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });

// Número decimal en texto, con punto y exponente opcional, como lo escribe Excel en el XML.
const DECIMAL_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,4})?$/;

/** Mayor valor absoluto que entra en `numeric(18,6)` (ADR-004). */
const MAX_ABS = new Exact('1e12');

// Dinero de las ventas [SUPUESTO, pedido del responsable 2026-11-17]: 4 decimales, mitad hacia arriba,
// redondeando solo al cerrar cada cálculo (ADR-004). Los intermedios conservan toda la precisión.
export const MONEY_PLACES = 4;
export const MoneyDecimal = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
export type MoneyValue = InstanceType<typeof MoneyDecimal>;

// Texto que acepta la API: sin signo, sin exponente, hasta 14 enteros y 4 decimales.
const MONEY_TEXT = /^\d{1,14}(\.\d{1,4})?$/;

/** Convierte un importe en texto; `null` si no cumple el formato de la API. Nunca acepta `number`. */
export function parseMoney(text: string): MoneyValue | null {
  return MONEY_TEXT.test(text) ? new MoneyDecimal(text) : null;
}

/** Como `parseMoney`, pero falla: para valores que vienen de la base o del código, no del cliente. */
export function money(text: string): MoneyValue {
  const value = parseMoney(text);
  if (!value) throw new Error(`Importe inválido: ${JSON.stringify(text)}`);
  return value;
}

/** Texto con exactamente 4 decimales, mitad hacia arriba. */
export function toMoneyText(value: MoneyValue): string {
  return value.toDecimalPlaces(MONEY_PLACES, Decimal.ROUND_HALF_UP).toFixed(MONEY_PLACES);
}

/**
 * Redondea un decimal escrito como texto a `places` decimales, mitad hacia arriba (ADR-004; C-6,
 * 2026-11-18: antes, mitad al par). Devuelve `null` si el texto no es un número o no entra en
 * `numeric(18,6)`.
 */
export function roundDecimalHalfUp(text: string, places: number): string | null {
  if (!DECIMAL_TEXT.test(text)) return null;
  const value = new Exact(text);
  if (!value.isFinite() || value.abs().gte(MAX_ABS)) return null;
  return value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);
}
