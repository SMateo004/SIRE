import { HttpStatus } from '@nestjs/common';
import { MoneyDecimal } from '@sisrep/shared';
import { PublicHttpError } from '../../../infra/http/index.js';

// Texto de un margen para los mensajes: "0.2" → "20 %". Con MoneyDecimal y no con money(), porque
// un margen puede ser negativo (precio bajo el costo) y money() solo acepta importes.
export const percent = (rate: string) =>
  `${new MoneyDecimal(rate).mul(100).toDecimalPlaces(2).toString().replace('.', ',')} %`;

export const MARGIN_LEVEL_TEXT = {
  PRODUCT: 'el margen mínimo propio',
  CATEGORY: 'el margen mínimo de la categoría',
  GLOBAL: 'el margen mínimo global',
} as const;

/**
 * El 422 del alta cuando el precio deja el margen bajo el mínimo: el mismo para el alta guiada y el
 * alta en un paso (POST /productos), con la misma función de margen. Sin margen.ver no dice cifras.
 */
export function belowMinMarginError(
  price: string,
  judged: { margin: string; minMargin: string; level: keyof typeof MARGIN_LEVEL_TEXT },
  canSeeMargin: boolean,
): PublicHttpError {
  return new PublicHttpError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'BELOW_MIN_MARGIN',
    canSeeMargin
      ? `Con el precio ${price} Bs el margen queda en ${percent(judged.margin)}, menor que ${MARGIN_LEVEL_TEXT[judged.level]} (${percent(judged.minMargin)}). Sube el precio o cambia el margen mínimo.`
      : 'El precio queda por debajo del margen mínimo: súbelo o pide que lo revise quien ve los márgenes.',
  );
}
