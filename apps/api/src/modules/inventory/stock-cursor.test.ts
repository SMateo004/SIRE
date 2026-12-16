import { describe, expect, it } from 'vitest';
import {
  decodeStockCursor,
  decodeStockPageCursor,
  encodeStockCursor,
  encodeStockPageCursor,
} from './internal/stock-cursor.js';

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

describe('cursor con orden y filtros (pantalla Stock)', () => {
  it('el orden por producto ascendente y sin filtros sigue siendo el cursor viejo', () => {
    const text = encodeStockPageCursor({ sort: 'product', dir: 'asc', filter: '', key: null, row });
    expect(text).toBe(encodeStockCursor(row));
    expect(decodeStockPageCursor(text)).toEqual({
      sort: 'product',
      dir: 'asc',
      filter: '',
      key: null,
      row,
    });
  });

  it.each([
    { sort: 'quantity', dir: 'desc', filter: 'abc', key: '-12.500', row },
    { sort: 'sku', dir: 'asc', filter: 'f1', key: 'SKU-001', row },
    { sort: 'product', dir: 'desc', filter: '', key: null, row },
  ] as const)('ida y vuelta: $sort $dir', (cursor) => {
    const text = encodeStockPageCursor(cursor);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeStockPageCursor(text)).toEqual(cursor);
  });

  const v2 = (value: Record<string, unknown>) =>
    Buffer.from(
      JSON.stringify({
        v: 2,
        s: 'sku',
        d: 'asc',
        f: '',
        k: 'X',
        r: [row.productName, row.productId, row.branchName, row.branchId],
        ...value,
      }),
    ).toString('base64url');

  it.each([
    ['versión desconocida', v2({ v: 3 })],
    ['orden desconocido', v2({ s: 'precio' })],
    ['dirección desconocida', v2({ d: 'arriba' })],
    ['orden por producto con valor', v2({ s: 'product', k: 'X' })],
    ['orden por columna sin valor', v2({ k: null })],
    ['cantidad que no es número', v2({ s: 'quantity', k: '1; drop table' })],
    ['fila sin uuid', v2({ r: ['a', 'x', 'b', row.branchId] })],
  ])('%s: null', (_name, text) => {
    expect(decodeStockPageCursor(text)).toBeNull();
  });
});

describe('cursores mal formados (OLEADA 5)', () => {
  const U1 = '018f0000-0000-7000-8000-0000000000a1';
  const U2 = '018f0000-0000-7000-8000-0000000000b2';
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

  it('el cursor simple exige cuatro textos y dos UUID: cada campo por separado', () => {
    expect(decodeStockCursor(b64(['p', U1, 'b', U2]))).not.toBeNull();
    expect(decodeStockCursor(b64([1, U1, 'b', U2]))).toBeNull();
    expect(decodeStockCursor(b64(['p', 2, 'b', U2]))).toBeNull();
    expect(decodeStockCursor(b64(['p', U1, 3, U2]))).toBeNull();
    expect(decodeStockCursor(b64(['p', U1, 'b', 4]))).toBeNull();
    expect(decodeStockCursor(b64(['p', 'no-uuid', 'b', U2]))).toBeNull();
    expect(decodeStockCursor(b64(['p', U1, 'b', 'no-uuid']))).toBeNull();
    expect(decodeStockCursor(b64(['p', U1, 'b']))).toBeNull();
    expect(decodeStockCursor(b64({ a: 1 }))).toBeNull();
  });

  it('el cursor con orden rechaza lo que no es objeto, o le falta filtro o llave', () => {
    const base = { v: 2, s: 'sku', d: 'asc', f: '', k: 'SKU-1', r: ['p', U1, 'b', U2] };
    expect(decodeStockPageCursor(b64(base))).not.toBeNull();
    expect(decodeStockPageCursor(b64(null))).toBeNull();
    expect(decodeStockPageCursor(b64('texto'))).toBeNull();
    expect(decodeStockPageCursor(b64(7))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, f: 3 }))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, k: 3 }))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, k: undefined }))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, v: 1 }))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, d: 'up' }))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, s: 'otro' }))).toBeNull();
    expect(decodeStockPageCursor(b64({ ...base, r: ['p', 'x', 'b', U2] }))).toBeNull();
  });
});
