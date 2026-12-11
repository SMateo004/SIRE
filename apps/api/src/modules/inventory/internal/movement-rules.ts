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
  // Reubicación (D-07): un par salida/entrada entre zonas de la misma sucursal.
  'RELOCATION',
  // Transferencias (OLEADA 2): salida del origen, y entrada/salida de EN_TRÁNSITO del destino y
  // entrada en su zona. Las de tránsito no pasan por recordMovement (no tocan costo).
  'TRANSFER_OUT',
  'TRANSIT_IN',
  'TRANSIT_OUT',
  'TRANSFER_IN',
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
    case 'TRANSFER_IN':
    case 'TRANSIT_IN':
      if (negative) throw new Error(`${type} lleva una cantidad positiva`);
      return magnitude;
    case 'TRANSFER_OUT':
    case 'TRANSIT_OUT':
      if (negative) throw new Error(`${type} recibe la cantidad que sale, en positivo`);
      return `-${magnitude}`;
    case 'SALE_EXIT':
      if (negative) throw new Error('SALE_EXIT recibe la cantidad que sale, en positivo');
      return `-${magnitude}`;
    case 'ADJUSTMENT':
    case 'CANCELLATION':
    case 'RELOCATION':
      return quantity;
  }
}

/** Una anulación invierte el movimiento original. */
export function reversedQuantity(original: string): string {
  return original.startsWith('-') ? original.slice(1) : `-${original}`;
}

export const isEntry = (signed: string): boolean => !signed.startsWith('-');
