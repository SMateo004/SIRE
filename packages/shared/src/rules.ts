// Reglas de validación comunes a la API y la web (decisiones del responsable del 2026-12-03, PLAN.md
// §1): un mismo valor en todas las pantallas y endpoints, para que ninguna acepte lo que otra rechaza.

/** Largo máximo del código de una ubicación (pasillo/estante/nivel), en todo el sistema. */
export const LOCATION_MAX_LENGTH = 60;

/** Largo mínimo del motivo de anular, devolver, revertir, reubicar y ajustar. */
export const REASON_MIN_LENGTH = 3;

/** Un costo unitario es mayor que 0 en todo el sistema: sin costo real no hay promedio ni margen. */
export function isPositiveCostText(value: string): boolean {
  return /^\d+(\.\d+)?$/.test(value) && !/^0+(\.0+)?$/.test(value);
}
