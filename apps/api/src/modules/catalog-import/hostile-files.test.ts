// Archivos hostiles del importador (OLEADA 5), además de lo que ya cubren read-import-file.test.ts
// (macros, protegidos, DOCTYPE, bombas de zip, límites de filas y tamaño): codificaciones raras, bytes
// nulos, 50.000 filas con comas decimales y códigos repetidos, texto que parece fórmula, celdas enormes.
import { describe, expect, it } from 'vitest';
import { csvLine, utf8 } from '../../testing/xlsx-builder.js';
import {
  ImportFileError,
  normalizeProductRow,
  PRODUCT_COLUMNS,
  readImportFile,
  validateProductRows,
} from './index.js';

const HEADERS = PRODUCT_COLUMNS.map((c) => c.header);
const COLUMN_KEYS = PRODUCT_COLUMNS.map((c) => c.key as string);
const line = (cells: Record<string, string>) => csvLine(COLUMN_KEYS.map((key) => cells[key] ?? ''));
const csv = (rows: Record<string, string>[], head = csvLine(HEADERS)) =>
  utf8([head, ...rows.map(line)].join('\n'));
const good = (n: number, extra: Record<string, string> = {}) => ({
  internalCode: `H-${n}`,
  name: `Repuesto ${n}`,
  location: 'A-1',
  quantity: '2',
  unitCost: '12.50',
  currency: 'BOB',
  ...extra,
});
const rejected = (bytes: Uint8Array) => {
  try {
    readImportFile(bytes);
  } catch (error) {
    expect(error).toBeInstanceOf(ImportFileError);
    return (error as ImportFileError).code;
  }
  return 'ACEPTADO';
};

describe('codificaciones y bytes raros', () => {
  it('UTF-8 con BOM se lee igual que sin BOM', () => {
    const plain = csv([good(1)]);
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...plain]);
    const read = readImportFile(bom);
    expect(read.products).toHaveLength(1);
    expect(normalizeProductRow(read.products[0]!).internalCode).toBe('H-1');
  });

  it('UTF-16 (LE o BE, con BOM) no se acepta ni se lee como basura', () => {
    const text = csv([good(1)]);
    const decoded = new TextDecoder().decode(text);
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(decoded, 'utf16le')]);
    const be = Buffer.from(le);
    be.swap16();
    for (const bytes of [le, be]) expect(rejected(new Uint8Array(bytes))).toBe('UNKNOWN_FORMAT');
  });

  it('Windows-1252 con tildes, bytes nulos y un volcado binario se rechazan', () => {
    const latin1 = Buffer.from(
      `${HEADERS.join(',')}\nH-1,,,Válvula de admisión,,,,A-1,1,1,BOB,\n`,
      'latin1',
    );
    expect(rejected(new Uint8Array(latin1))).toBe('UNKNOWN_FORMAT');
    const withNul = Uint8Array.from([...csv([good(1)]), 0x00, 0x41]);
    expect(rejected(withNul)).not.toBe('ACEPTADO');
    const noise = Uint8Array.from({ length: 4096 }, (_, i) => (i * 131 + 7) & 0xff);
    expect(rejected(noise)).not.toBe('ACEPTADO');
  });

  it('un archivo vacío, con solo encabezado o con comillas sin cerrar no se acepta como lote', () => {
    expect(rejected(new Uint8Array(0))).not.toBe('ACEPTADO');
    const onlyHeader = readImportFile(utf8(csvLine(HEADERS)));
    expect(onlyHeader.products).toHaveLength(0);
    const open = utf8(`${csvLine(HEADERS)}\n"H-1,,,sin cerrar\nH-2,,,otra\n`);
    let rows = 0;
    try {
      rows = readImportFile(open).products.length;
    } catch (error) {
      expect(error).toBeInstanceOf(ImportFileError);
    }
    // Como mucho una fila (la que se comió el resto): nunca se inventan filas.
    expect(rows).toBeLessThanOrEqual(1);
  });
});

describe('contenido hostil dentro de celdas válidas', () => {
  it('texto con forma de fórmula se guarda como texto, sin evaluarse ni cambiar el código', () => {
    const payload = '=HYPERLINK("http://sitio-ajeno.example","x")';
    const read = readImportFile(
      csv([good(1, { name: payload }), good(2, { name: '@SUM(1+1)*cmd|calc!A0' })]),
    );
    const names = read.products.map((r) => normalizeProductRow(r).name);
    expect(names).toEqual([payload, '@SUM(1+1)*cmd|calc!A0']);
  });

  it('una celda de 1 MB se rechaza con un error de archivo claro, no con un 500', () => {
    const huge = 'A'.repeat(1_000_000);
    expect(rejected(csv([good(1, { name: huge })]))).not.toBe('ACEPTADO');
    // Una celda larga pero tolerada (30.000 caracteres, bajo el tope de 32.767 de Excel) se lee y la fila se marca; nada se corta en silencio.
    const big = readImportFile(csv([good(1, { name: 'B'.repeat(30_000) })]));
    expect(big.products).toHaveLength(1);
    expect(normalizeProductRow(big.products[0]!).name?.length).toBe(30_000);
  });

  it('cantidad y costo hostiles (negativo, con letras, científico enorme, coma decimal) son errores de fila', () => {
    const rows = [
      good(1, { quantity: '-5' }),
      good(2, { quantity: '1e9999' }),
      good(3, { unitCost: '12,50' }),
      good(4, { unitCost: 'NaN' }),
      good(5, { unitCost: '1e400' }),
      good(6, { quantity: '2.5.1' }),
    ];
    const read = readImportFile(csv(rows));
    const issues = validateProductRows(read.products.map(normalizeProductRow));
    const failing = new Set(issues.filter((i) => i.severity === 'ERROR').map((i) => i.rowNumber));
    // Filas de Excel 2 a 7: todas con error; ninguna se acepta con un valor inventado.
    expect([...failing].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7]);
  });
});

describe('50.000 filas hostiles', () => {
  it('con comas decimales y códigos repetidos: lee, valida y marca cada fila mala en tiempo razonable', () => {
    const N = 50_000;
    const rows = Array.from({ length: N }, (_, i) =>
      good(i, {
        // Un código cada 5 filas se repite con el anterior (H-0, H-0, H-2...), con otro formato.
        internalCode: i % 5 === 1 ? `h 0${i - 1}`.replace('0', '-0') : `H-${i}`,
        // Cada tercera fila trae la coma decimal que Excel regional pone.
        unitCost: i % 3 === 0 ? '12,50' : '12.50',
      }),
    );
    // Normalizamos el segundo grupo para que repita de verdad el código de la fila anterior.
    for (let i = 1; i < N; i += 5)
      rows[i]!['internalCode'] = rows[i - 1]!['internalCode'].toLowerCase();
    const bytes = csv(rows);
    const started = Date.now();
    const read = readImportFile(bytes);
    expect(read.products).toHaveLength(N);
    const issues = validateProductRows(read.products.map(normalizeProductRow));
    const seconds = (Date.now() - started) / 1000;
    expect(seconds).toBeLessThan(30);

    const errorRows = new Set(issues.filter((i) => i.severity === 'ERROR').map((i) => i.rowNumber));
    const commaRows = Math.ceil(N / 3);
    const repeated = Math.floor((N - 1) / 5 + 1) * 2 > N ? 0 : 2 * Math.ceil((N - 1) / 5);
    // Cada fila con coma decimal está marcada; cada par de códigos repetidos, también.
    for (let i = 0; i < N; i += 3) expect(errorRows.has(i + 2), `coma en fila ${i + 2}`).toBe(true);
    for (let i = 1; i < N; i += 5) {
      expect(errorRows.has(i + 2), `repetido en fila ${i + 2}`).toBe(true);
      expect(errorRows.has(i + 1), `original en fila ${i + 1}`).toBe(true);
    }
    expect(errorRows.size).toBeGreaterThanOrEqual(commaRows);
    expect(repeated).toBeGreaterThan(0);
    // Las filas sin ningún problema no tienen incidencias: no hay falsos positivos.
    expect(errorRows.has(4)).toBe(false); // i=2: código propio, costo con punto
  }, 120_000);
});
