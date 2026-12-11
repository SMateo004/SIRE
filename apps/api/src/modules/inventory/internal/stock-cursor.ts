// Cursor de GET /stock sin producto [SUPUESTO IC-18]. Opaco para el cliente: base64url de la última
// fila de la página, con el orden total (nombre del producto, id del producto, nombre de la
// sucursal, id de la sucursal). Un cursor que no se puede leer es un 422, nunca un 500.

export interface StockCursor {
  productName: string;
  productId: string;
  branchName: string;
  branchId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeStockCursor(cursor: StockCursor): string {
  return Buffer.from(
    JSON.stringify([cursor.productName, cursor.productId, cursor.branchName, cursor.branchId]),
    'utf8',
  ).toString('base64url');
}

/** El cursor leído, o null si no tiene la forma esperada. */
export function decodeStockCursor(text: string): StockCursor | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 4) return null;
  const [productName, productId, branchName, branchId] = parsed as unknown[];
  if (
    typeof productName !== 'string' ||
    typeof branchName !== 'string' ||
    typeof productId !== 'string' ||
    typeof branchId !== 'string' ||
    !UUID.test(productId) ||
    !UUID.test(branchId)
  ) {
    return null;
  }
  return { productName, productId, branchName, branchId };
}

// Con orden y filtros (pantalla Stock): el cursor lleva además la columna de orden, la dirección, el
// valor de esa columna en la última fila y una huella de los filtros de texto. Si el cliente cambia
// el orden o los filtros y reusa el cursor, es un 422: vuelve a la primera página. El cursor viejo
// (lista de 4) sigue valiendo para el orden por producto ascendente y sin filtros.

export const STOCK_SORTS = ['product', 'sku', 'branch', 'location', 'quantity'] as const;
export type StockSort = (typeof STOCK_SORTS)[number];
export type SortDirection = 'asc' | 'desc';

export interface StockPageCursor {
  sort: StockSort;
  dir: SortDirection;
  /** Huella de los filtros de texto; '' sin filtros. */
  filter: string;
  /** Valor de la columna de orden en la última fila (null con el orden por producto). */
  key: string | null;
  row: StockCursor;
}

export function encodeStockPageCursor(cursor: StockPageCursor): string {
  if (cursor.sort === 'product' && cursor.dir === 'asc' && cursor.filter === '') {
    return encodeStockCursor(cursor.row);
  }
  const { row } = cursor;
  return Buffer.from(
    JSON.stringify({
      v: 2,
      s: cursor.sort,
      d: cursor.dir,
      f: cursor.filter,
      k: cursor.key,
      r: [row.productName, row.productId, row.branchName, row.branchId],
    }),
    'utf8',
  ).toString('base64url');
}

/** El cursor leído (viejo o nuevo), o null si no tiene la forma esperada. */
export function decodeStockPageCursor(text: string): StockPageCursor | null {
  const legacy = decodeStockCursor(text);
  if (legacy) return { sort: 'product', dir: 'asc', filter: '', key: null, row: legacy };
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { v, s, d, f, k, r } = parsed as Record<string, unknown>;
  if (v !== 2 || !STOCK_SORTS.includes(s as StockSort) || (d !== 'asc' && d !== 'desc')) {
    return null;
  }
  if (typeof f !== 'string' || !(k === null || typeof k === 'string')) return null;
  if ((s === 'product') !== (k === null)) return null;
  if (s === 'quantity' && !/^-?\d{1,15}(\.\d{1,6})?$/.test(k as string)) return null;
  const row = decodeStockCursor(Buffer.from(JSON.stringify(r), 'utf8').toString('base64url'));
  if (!row) return null;
  return { sort: s as StockSort, dir: d, filter: f, key: k, row };
}
