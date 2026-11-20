import { describe, expect, it } from 'vitest';
import { decodeStockCursor, encodeStockCursor } from './internal/stock-cursor.js';

const row = {
  productName: 'Filtro de aceite "premium" ñ',
  productId: '019a2b00-0000-7000-8000-000000000001',
  branchName: 'Sucursal Norte',
  branchId: '019a2b00-0000-7000-8000-000000000002',
};

describe('cursor de GET /stock [SUPUESTO IC-18]', () => {
  it('ida y vuelta, también con comillas y tildes en el nombre', () => {
    const text = encodeStockCursor(row);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeStockCursor(text)).toEqual(row);
  });

  it.each([
    ['vacío', ''],
    ['no es base64 de JSON', 'no-es-un-cursor'],
    ['JSON que no es lista', Buffer.from('{"a":1}').toString('base64url')],
    ['lista corta', Buffer.from('["a","b"]').toString('base64url')],
    [
      'id que no es uuid',
      Buffer.from(JSON.stringify(['a', 'x', 'b', row.branchId])).toString('base64url'),
    ],
    [
      'nombre que no es texto',
      Buffer.from(JSON.stringify([1, row.productId, 'b', row.branchId])).toString('base64url'),
    ],
  ])('%s: null', (_name, text) => {
    expect(decodeStockCursor(text)).toBeNull();
  });
});
