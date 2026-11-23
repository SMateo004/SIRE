// Reglas del kardex que no dependen de la base. La migración 0014 repite el signo por tipo como
// CHECK (stock_movement_sign_by_type): esta función decide, la base es la segunda barrera.

const DECIMAL = /^[+-]?\d+(\.\d+)?$/;
const ZERO = /^[+-]?0+(\.0+)?$/;

export const MOVEMENT_TYPES = [
  'PURCHASE_ENTRY',
  'SALE_EXIT',
  'ADJUSTMENT',
  'RETURN',
  'CANCELLATION',
  // Stock inicial del importador (IMP-23): entrada, siempre con costo.
  'INITIAL_STOCK',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/**
 * Cantidad con signo para el kardex. `quantity` es la magnitud (positiva) en entradas y salidas; en
 * ajustes y anulaciones ya viene con signo, porque pueden ir para los dos lados.
 */
export function signedQuantity(type: MovementType, quantity: string): string {
  if (!DECIMAL.test(quantity) || ZERO.test(quantity)) {
    throw new Error(`Cantidad inválida para el kardex: ${quantity}`);
  }
  const negative = quantity.startsWith('-');
  const magnitude = quantity.replace(/^[+-]/, '');
  switch (type) {
    case 'PURCHASE_ENTRY':
    case 'RETURN':
    case 'INITIAL_STOCK':
      if (negative) throw new Error(`${type} lleva una cantidad positiva`);
      return magnitude;
    case 'SALE_EXIT':
      if (negative) throw new Error('SALE_EXIT recibe la cantidad que sale, en positivo');
      return `-${magnitude}`;
    case 'ADJUSTMENT':
    case 'CANCELLATION':
      return quantity;
  }
}

/** Una anulación invierte el movimiento original. */
export function reversedQuantity(original: string): string {
  return original.startsWith('-') ? original.slice(1) : `-${original}`;
}

export const isEntry = (signed: string): boolean => !signed.startsWith('-');
