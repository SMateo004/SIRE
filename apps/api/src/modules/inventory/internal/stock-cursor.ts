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
