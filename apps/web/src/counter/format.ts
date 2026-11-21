import { DEFAULT_LOCALE } from '@sisrep/shared';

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

/** "5.000" → "5". */
export function formatQuantity(text: string): string {
  return quantity.format(Number(text));
}
