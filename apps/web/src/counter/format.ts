import { DEFAULT_LOCALE, money as decimal, MoneyDecimal } from '@sisrep/shared';

// Solo para mostrar: los importes viajan y se guardan como texto (ADR-004). Ningún cálculo usa estos
// números.

const money = (places: number) =>
  new Intl.NumberFormat(DEFAULT_LOCALE, {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });

/** "50.00" → "Bs 50,00". Con `places` = 4 para costos unitarios. */
export function formatBs(text: string, places = 2): string {
  return `Bs ${money(places).format(Number(text))}`;
}

const quantity = new Intl.NumberFormat(DEFAULT_LOCALE, { maximumFractionDigits: 3 });

/**
 * Un precio de venta: 2 decimales, salvo que tenga céntimos de céntimo (el precio por margen se
 * redondea a 4). El mismo formato en el alta, el aviso de creado y el precio vigente.
 */
export function formatPrice(text: string): string {
  return formatBs(text, /\.\d{2}0*$|^\d+$/.test(text) ? 2 : 4);
}

/** "5.000" → "5". */
export function formatQuantity(text: string): string {
  return quantity.format(Number(text));
}

const dateTime = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/La_Paz',
});

/** Fecha y hora de Bolivia: «02/12/2026, 18:14». */
export const formatDateTime = (iso: string): string => dateTime.format(new Date(iso));

/** Fecha de alta y quién la hizo: «Alta: 02/12/2026, 18:14 · admin» (hora de Bolivia). */
export function formatCreated(createdAt: string, createdBy: string | null): string {
  return `Alta: ${dateTime.format(new Date(createdAt))} · ${createdBy ?? 'sin registro de quién'}`;
}

/**
 * Un importe de la API para ponerlo en un campo que la persona puede corregir: "646.0000" → "646,00".
 * Con coma decimal y sin separador de miles, como se escribe en el mostrador; hacia arriba al centavo,
 * para que un monto recibido nunca quede por debajo del total.
 */
export function formatAmountInput(text: string): string {
  return decimal(text).toDecimalPlaces(2, MoneyDecimal.ROUND_UP).toFixed(2).replace('.', ',');
}
