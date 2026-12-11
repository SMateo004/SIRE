import { allocateExtraCosts, money, MoneyDecimal, realUnitCosts } from '@sisrep/shared';
import { ApiError } from '../api/errors';

// Reglas de la interfaz del mostrador. Solo ordenan lo que se muestra: quien hace cumplir permisos,
// márgenes y costos es la API (ADR-005, ADR-006). La fórmula del margen no se recalcula aquí
// (CLAUDE.md §3): la alerta sale de la respuesta de la venta.

export type CounterPath =
  | '/buscar'
  | '/venta'
  | '/cotizacion'
  | '/compra'
  | '/transferencias'
  | '/productos'
  | '/stock'
  | '/caja'
  | '/ventas'
  | '/configuracion'
  | '/importacion'
  | '/usuarios'
  | '/roles'
  | '/auditoria'
  | '/atributos';

export interface CounterScreen {
  path: CounterPath;
  title: string;
}

type Need =
  | { all: readonly string[] }
  | { any: readonly string[] }
  | { all: readonly string[]; any: readonly string[] };

const SCREENS: readonly (CounterScreen & { need: Need })[] = [
  { path: '/buscar', title: 'Buscar repuestos', need: { all: ['producto.ver'] } },
  { path: '/venta', title: 'Venta rápida', need: { all: ['producto.ver', 'venta.crear'] } },
  { path: '/cotizacion', title: 'Cotización', need: { all: ['producto.ver', 'venta.crear'] } },
  // La API pide los tres permisos para registrar una compra (A-M18) y compra.recepcionar en la
  // sucursal; /auth/me da los permisos de la sucursal activa (auditoría de flujos admin).
  {
    path: '/compra',
    title: 'Compra',
    need: {
      all: [
        'producto.ver',
        'compra.crear',
        'compra.registrar_costo',
        'compra.confirmar',
        'compra.recepcionar',
      ],
    },
  },
  {
    path: '/transferencias',
    title: 'Transferencias',
    need: { all: ['transferencia.ver'] },
  },
  { path: '/productos', title: 'Productos', need: { any: ['producto.crear', 'producto.editar'] } },
  { path: '/stock', title: 'Stock por sucursal', need: { all: ['stock.ver'] } },
  // Solo lectura: ventas del día y cierre de caja.
  { path: '/caja', title: 'Caja del día', need: { all: ['reporte.ver'] } },
  // Encontrar la venta pide venta.crear en su sucursal (GET /ventas?numero=, PD-13).
  {
    path: '/ventas',
    title: 'Anular o devolver',
    need: { all: ['venta.crear'], any: ['venta.anular', 'venta.devolver'] },
  },
  {
    path: '/configuracion',
    title: 'Configuración',
    need: { any: ['configuracion.gestionar', 'tipo_cambio.gestionar', 'precio.editar'] },
  },
  { path: '/importacion', title: 'Importación', need: { all: ['importacion.ejecutar'] } },
  { path: '/usuarios', title: 'Usuarios', need: { all: ['usuario.gestionar'] } },
  { path: '/roles', title: 'Roles y permisos', need: { all: ['rol.gestionar'] } },
  { path: '/auditoria', title: 'Auditoría', need: { all: ['auditoria.ver'] } },
  { path: '/atributos', title: 'Atributos', need: { all: ['atributo.gestionar'] } },
];

export const COUNTER_TITLES = Object.fromEntries(SCREENS.map((s) => [s.path, s.title])) as Record<
  CounterPath,
  string
>;

const meets = (permissions: readonly string[], need: Need) =>
  ('all' in need ? need.all.every((p) => permissions.includes(p)) : true) &&
  ('any' in need ? need.any.some((p) => permissions.includes(p)) : true);

/** Las pantallas que el usuario puede usar, en el orden del menú. */
export function screensFor(permissions: readonly string[]): CounterScreen[] {
  return SCREENS.filter((s) => meets(permissions, s.need)).map(({ path, title }) => ({
    path,
    title,
  }));
}

/** Costos y costo real solo con producto.ver_costo (CLAUDE.md §4). */
export function canSeeCost(permissions: readonly string[]): boolean {
  return permissions.includes('producto.ver_costo');
}

/**
 * Costo real de la compra que se registra: también con compra.registrar_costo, que no abre costos
 * fuera de la compra (CLAUDE.md §4, C-7). La API aplica la misma regla en /compras.
 */
export function canSeePurchaseCost(permissions: readonly string[]): boolean {
  return canSeeCost(permissions) || permissions.includes('compra.registrar_costo');
}

/**
 * Secciones de la configuración. Cada una pide el permiso de su ruta en la API; leer márgenes y el
 * interruptor pide además margen.ver (GET /configuracion/margen).
 */
/**
 * "2026-12-01T08:00" (campo datetime-local, hora de Bolivia) → "2026-12-01T08:00:00-04:00". Bolivia
 * no tiene horario de verano: el desfase es siempre -04:00, sea cual sea la zona de la PC. Vacío o
 * mal formado: null.
 */
export function boliviaLocalToIso(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00-04:00` : null;
}

/** Cerrar la caja pide caja.cerrar (de sucursal: la API lo vuelve a exigir en la sucursal del cierre). */
export function canCloseCash(permissions: readonly string[]): boolean {
  return permissions.includes('caja.cerrar');
}

export function canVoidSale(permissions: readonly string[]): boolean {
  return permissions.includes('venta.anular');
}

export function canReturnSale(permissions: readonly string[]): boolean {
  return permissions.includes('venta.devolver');
}

/**
 * Lo que queda por devolver de cada línea: lo vendido menos lo ya devuelto. Solo ordena la pantalla;
 * la API vuelve a comprobarlo (RETURN_EXCEEDS_SOLD).
 */
export function returnableByLine(sale: {
  lines: readonly { id: string; quantity: number }[];
  returns: readonly { items: readonly { saleItemId: string; quantity: number }[] }[];
}): Map<string, number> {
  const returned = new Map<string, number>();
  for (const ret of sale.returns) {
    for (const item of ret.items) {
      returned.set(item.saleItemId, (returned.get(item.saleItemId) ?? 0) + item.quantity);
    }
  }
  return new Map(
    sale.lines.map((line) => [line.id, Math.max(0, line.quantity - (returned.get(line.id) ?? 0))]),
  );
}

/**
 * Bolivianos escritos en la caja ("1.234,5", "1234.50", "90") → "1234.50"; null si no es un importe
 * con hasta 2 decimales.
 */
export function cashAmount(text: string): string | null {
  const clean = text.trim().replace(/\s/g, '');
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, cents = ''] = normalized.split('.');
  return `${String(Number(whole))}.${cents.padEnd(2, '0')}`;
}

/** Revertir un lote aplicado pide importacion.revertir (solo ADMIN); la API lo vuelve a exigir. */
export function canRevertImport(permissions: readonly string[]): boolean {
  return permissions.includes('importacion.revertir');
}

/** Tipo de contenido del archivo que se sube: por extensión, porque el navegador a veces no lo da. */
export function importContentType(fileName: string): string {
  return /\.csv$/i.test(fileName)
    ? 'text/csv'
    : /\.xlsx$/i.test(fileName)
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'application/octet-stream';
}

export function configSections(permissions: readonly string[]) {
  const has = (key: string) => permissions.includes(key);
  return {
    margins: has('precio.editar') && has('margen.ver'),
    alertSwitch: has('configuracion.gestionar') && has('margen.ver'),
    taxes: has('configuracion.gestionar'),
    rules: has('configuracion.gestionar'),
    exchangeRate: has('tipo_cambio.gestionar'),
  };
}

export type SaleOutcome =
  | { kind: 'DONE' }
  | { kind: 'DONE_BELOW_MARGIN' }
  | { kind: 'NEEDS_ADMIN' }
  | { kind: 'NEEDS_REASON' }
  | { kind: 'ERROR'; message: string };

/**
 * Qué hacer con la respuesta de POST /ventas (o de convertir una cotización):
 * - interruptor apagado: la venta queda y se alerta si quedó bajo el mínimo;
 * - interruptor encendido sin venta.bajo_margen: hace falta un administrador (403);
 * - interruptor encendido con el permiso: hace falta el motivo (422).
 */
export function saleOutcome(
  result: { sale: { belowMinimum: boolean } } | { error: unknown },
): SaleOutcome {
  if ('sale' in result) return { kind: result.sale.belowMinimum ? 'DONE_BELOW_MARGIN' : 'DONE' };
  const { error } = result;
  if (!(error instanceof ApiError)) {
    return { kind: 'ERROR', message: 'No se pudo registrar la venta. Vuelve a intentarlo.' };
  }
  if (error.code === 'BELOW_MARGIN_AUTHORIZATION_REQUIRED') return { kind: 'NEEDS_ADMIN' };
  if (error.code === 'BELOW_MARGIN_REASON_REQUIRED') return { kind: 'NEEDS_REASON' };
  return { kind: 'ERROR', message: error.message };
}

/** Exactas y parciales, cada grupo en el orden en que llegó (ADR-027 §8). */
export function splitMatches<T extends { match: 'EXACT' | 'PARTIAL' }>(items: readonly T[]) {
  return {
    exact: items.filter((i) => i.match === 'EXACT'),
    partial: items.filter((i) => i.match === 'PARTIAL'),
  };
}

export function totalStock(item: { stock: readonly { quantity: string }[] }): number {
  return item.stock.reduce((sum, s) => sum + Number(s.quantity), 0);
}

/** Sin stock en ninguna sucursal visible y con equivalentes registrados (CLAUDE.md §7). */
export function needsEquivalents(item: {
  stock: readonly { quantity: string }[];
  hasEquivalents: boolean;
}): boolean {
  return item.hasEquivalents && totalStock(item) === 0;
}

const QUANTITY = /^\d{1,11}$/;
const UNIT_COST = /^\d{1,12}(\.\d{1,4})?$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

/**
 * Costo real unitario de cada línea con las funciones de la API (@sisrep/shared): mayor resto al
 * centavo y 4 decimales. Null mientras falte un dato o alguno no sea válido.
 */
export function previewRealCosts(
  lines: readonly { quantity: string; unitCost: string }[],
  extras: readonly { amount: string; allocation: 'BY_VALUE' | 'BY_UNIT' }[],
): string[] | null {
  if (lines.length === 0) return null;
  if (lines.some((l) => !QUANTITY.test(l.quantity) || Number(l.quantity) === 0)) return null;
  if (lines.some((l) => !UNIT_COST.test(l.unitCost))) return null;
  if (extras.some((e) => !AMOUNT.test(e.amount) || Number(e.amount) === 0)) return null;
  try {
    const allocated = allocateExtraCosts(
      lines,
      extras.map((e) => ({ amount: e.amount, method: e.allocation })),
    );
    return realUnitCosts(lines, allocated);
  } catch {
    return null;
  }
}

const PERCENT = /^\d{1,2}(\.\d{1,2})?$/;

/** "25" → "0.2500": la API guarda el margen como tasa, 0 ≤ m < 1 y hasta 4 decimales. */
export function percentToRate(percent: string): string | null {
  const text = percent.trim();
  if (!PERCENT.test(text)) return null;
  return money(text).div(100).toFixed(4);
}

/** "0.2500" → "25". Con MoneyDecimal: un margen puede ser negativo (precio bajo el costo). */
export function rateToPercent(rate: string): string {
  return new MoneyDecimal(rate).times(100).toFixed();
}

/**
 * Importe escrito en el mostrador ("156,25", "1.234,5" o "156.25") → texto de la API con punto, o
 * null si no es un importe mayor que 0 con hasta 4 decimales.
 */
export function moneyInput(text: string): string | null {
  const clean = text.trim().replace(/\s/g, '');
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(normalized) || /^0+(\.0+)?$/.test(normalized)) return null;
  return normalized.replace(/^0+(?=\d)/, '');
}
