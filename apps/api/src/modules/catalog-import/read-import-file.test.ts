import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildXlsx,
  buildZip,
  csvLine,
  deflateRepeated,
  utf8,
  type CellSpec,
  type SheetSpec,
} from '../../testing/xlsx-builder.js';
import {
  COMPATIBILITY_COLUMNS,
  IMPORT_LIMITS,
  ImportFileError,
  PRODUCT_COLUMNS,
  readImportFile,
  type ImportFileErrorCode,
} from './index.js';

// IMP-04 y IMP-05 (docs/plan-importador.md). Cada archivo se arma en el test.

const PRODUCT_HEADERS: string[] = PRODUCT_COLUMNS.map((c) => c.header);
const COMPAT_HEADERS: string[] = COMPATIBILITY_COLUMNS.map((c) => c.header);

const productRow = (code: string): CellSpec[] => [
  code,
  'OEM-FALSO-1',
  null,
  'Repuesto de prueba',
  'Marca Ficticia',
  'Categoría Falsa',
  null,
  'Z-00-0',
  3,
  1.23,
  'BOB',
  null,
];

const productsSheet = (rows: CellSpec[][] = [productRow('FICT-1')]): SheetSpec => ({
  name: 'Productos',
  rows: [PRODUCT_HEADERS, ...rows],
});

function expectFileError(read: () => unknown, code: ImportFileErrorCode): ImportFileError {
  let caught: unknown;
  try {
    read();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ImportFileError);
  const error = caught as ImportFileError;
  expect(error.code).toBe(code);
  expect(error.message).not.toBe('');
  return error;
}

const DOCTYPE_LOLZ =
  '<!DOCTYPE lolz [<!ENTITY lol "lol">' +
  '<!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">' +
  '<!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">' +
  '<!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">' +
  '<!ENTITY lol5 "&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;">' +
  '<!ENTITY lol6 "&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;&lol5;">' +
  '<!ENTITY lol7 "&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;&lol6;">' +
  '<!ENTITY lol8 "&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;&lol7;">' +
  '<!ENTITY lol9 "&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;&lol8;">]>';
const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

describe('IMP-04: lector de xlsx y CSV', () => {
  it('lee un xlsx válido y devuelve el hash SHA-256 del archivo', () => {
    const bytes = buildXlsx([productsSheet()]);
    const file = readImportFile(bytes);
    expect(file.format).toBe('xlsx');
    expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(file.products).toHaveLength(1);

    const changed = Uint8Array.from(bytes);
    const last = changed.length - 1;
    changed[last] = changed[last]! ^ 1;
    expect(readImportFile(changed).sha256).not.toBe(file.sha256);
  });

  it('rechaza un archivo de más de 20 MB', () => {
    const big = new Uint8Array(IMPORT_LIMITS.maxFileBytes + 1).fill(0x61);
    expectFileError(() => readImportFile(big), 'FILE_TOO_LARGE');
  });

  it('acepta 50.000 filas y rechaza 50.001, en xlsx y en CSV', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => [`F-${i}`] as CellSpec[]);
    expect(readImportFile(buildXlsx([productsSheet(rows(50_000))])).products).toHaveLength(50_000);
    expectFileError(
      () => readImportFile(buildXlsx([productsSheet(rows(50_001))])),
      'TOO_MANY_ROWS',
    );

    const csv = (n: number) =>
      utf8([csvLine(PRODUCT_HEADERS), ...Array.from({ length: n }, (_, i) => `F-${i}`)].join('\n'));
    expect(readImportFile(csv(50_000)).products).toHaveLength(50_000);
    expectFileError(() => readImportFile(csv(50_001)), 'TOO_MANY_ROWS');
  });

  it('rechaza un formato desconocido: binario o texto que no es UTF-8', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expectFileError(() => readImportFile(png), 'UNKNOWN_FORMAT');
    // "Código" en Windows-1252: Excel lo guarda así con "CSV (delimitado por comas)".
    const latin1 = Uint8Array.from([0x43, 0xf3, 0x64, 0x69, 0x67, 0x6f, 0x0a]);
    expectFileError(() => readImportFile(latin1), 'UNKNOWN_FORMAT');
    // Un zip que no es un libro de Excel.
    const zip = buildZip([{ name: 'leame.txt', data: utf8('hola') }]);
    expectFileError(() => readImportFile(zip), 'UNKNOWN_FORMAT');
  });

  it('rechaza un archivo con macros, por la parte VBA o por el tipo de contenido', () => {
    const withVba = buildXlsx([productsSheet()], {
      extraEntries: [{ name: 'xl/vbaProject.bin', data: Uint8Array.from([1, 2, 3]) }],
    });
    expectFileError(() => readImportFile(withVba), 'MACROS_NOT_ALLOWED');
    const macroType = buildXlsx([productsSheet()], { macroEnabled: true });
    expectFileError(() => readImportFile(macroType), 'MACROS_NOT_ALLOWED');
  });

  it('rechaza un archivo protegido: contenedor OLE o entrada cifrada', () => {
    const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expectFileError(() => readImportFile(ole), 'PROTECTED_FILE');
    const encrypted = buildZip([
      { name: '[Content_Types].xml', data: utf8('<Types/>'), encrypted: true },
    ]);
    expectFileError(() => readImportFile(encrypted), 'PROTECTED_FILE');
  });

  it('rechaza un <!DOCTYPE> con entidades anidadas en la hoja, en sharedStrings y en workbook.xml', () => {
    const lolzSheet =
      `<?xml version="1.0" encoding="UTF-8"?>${DOCTYPE_LOLZ}` +
      `<worksheet xmlns="${SHEET_NS}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&lol9;</t></is></c></row></sheetData></worksheet>`;
    expectFileError(
      () => readImportFile(buildXlsx([{ name: 'Productos', rows: [], rawXml: lolzSheet }])),
      'DOCTYPE_NOT_ALLOWED',
    );

    const lolzStrings =
      `<?xml version="1.0" encoding="UTF-8"?>${DOCTYPE_LOLZ}` +
      `<sst xmlns="${SHEET_NS}"><si><t>&lol9;</t></si></sst>`;
    expectFileError(
      () => readImportFile(buildXlsx([productsSheet()], { sharedStringsXml: lolzStrings })),
      'DOCTYPE_NOT_ALLOWED',
    );

    // workbook.xml con DOCTYPE: se arma a mano para no depender del orden de las partes.
    const lolzWorkbook = buildZip([
      { name: '[Content_Types].xml', data: utf8('<Types/>') },
      {
        name: 'xl/workbook.xml',
        data: utf8(
          `<?xml version="1.0"?>${DOCTYPE_LOLZ}<workbook xmlns="${SHEET_NS}"><sheets/></workbook>`,
        ),
      },
    ]);
    expectFileError(() => readImportFile(lolzWorkbook), 'DOCTYPE_NOT_ALLOWED');
  });

  it('no descomprime las partes que no lee: una bomba en otra hoja o en un adjunto no se toca', () => {
    const bomb = deflateRepeated('', new Uint8Array(1 << 20).fill(0x20), 256, '');
    const bytes = buildXlsx(
      [
        productsSheet(),
        { name: 'Validación', rows: [], rawXml: '<no-es-xml' },
        { name: 'Instrucciones', rows: [], rawXml: '<<<' },
      ],
      { extraEntries: [{ name: 'xl/media/imagen.bin', deflated: bomb }] },
    );
    const file = readImportFile(bytes);
    expect(file.products).toHaveLength(1);
    expect(file.decompressedBytes).toBeLessThan(64 * 1024);
  });

  it('cuenta el texto de las celdas: un texto compartido largo repetido en todas las celdas no pasa', () => {
    // 1 texto de 32.000 caracteres y 50.000 filas × 12 celdas que lo usan: unos 15 MiB de XML que
    // se expanden a 19.200 millones de caracteres al resolver las celdas.
    const long = 'x'.repeat(32_000);
    const rows = Array.from({ length: 50_000 }, () => Array.from({ length: 12 }, () => long));
    const started = performance.now();
    expectFileError(
      () => readImportFile(buildXlsx([productsSheet(rows)])),
      'DECOMPRESSED_TOO_LARGE',
    );
    expect(performance.now() - started).toBeLessThan(30_000);
  }, 60_000);

  it('no evalúa fórmulas: usa el valor guardado y marca la fórmula sin valor', () => {
    const row = productRow('FICT-1');
    row[8] = { formula: '1+2', value: '3' };
    row[9] = { formula: 'NOW()' };
    const file = readImportFile(buildXlsx([productsSheet([row])]));
    const cells = file.products[0]!.cells;
    expect(cells[8]).toEqual({ kind: 'number', text: '3' });
    expect(cells[9]).toEqual({ kind: 'formula-without-value', text: '' });
  });
});

describe('IMP-05: encabezados', () => {
  it('la plantilla real del repositorio pasa, con sus dos filas de ejemplo', () => {
    const template = readFileSync(
      new URL('../../../../../docs/plantillas/plantilla-productos.xlsx', import.meta.url),
    );
    const file = readImportFile(new Uint8Array(template));
    expect(file.products.map((r) => r.rowNumber)).toEqual([2, 3]);
    expect(file.products.map((r) => r.cells[0]?.text)).toEqual(['EJEMPLO-001', 'EJEMPLO-002']);
    expect(file.products[1]!.cells[9]).toEqual({ kind: 'number', text: '4.5599999999999996' });
    expect(file.products[1]!.cells[10]?.text).toBe('BOB');
    expect(file.compatibility?.[0]?.cells[0]?.text).toBe('EJEMPLO-001');
    // Instrucciones (5 KB) y Validación (4 MB) no se descomprimen.
    expect(file.decompressedBytes).toBeLessThan(5 * 1024 * 1024);
  });

  it('una columna renombrada es error de archivo y dice cuál', () => {
    const headers = [...PRODUCT_HEADERS];
    headers[2] = 'Prov';
    const error = expectFileError(
      () => readImportFile(buildXlsx([{ name: 'Productos', rows: [headers] }])),
      'HEADER_MISMATCH',
    );
    expect(error.message).toContain('C');
    expect(error.message).toContain('Proveedor');
  });

  it('dos columnas cambiadas de lugar son error de archivo', () => {
    const headers = [...PRODUCT_HEADERS];
    [headers[1], headers[2]] = [headers[2]!, headers[1]!];
    expectFileError(
      () => readImportFile(buildXlsx([{ name: 'Productos', rows: [headers] }])),
      'HEADER_MISMATCH',
    );
  });

  it('una columna de más con encabezado es error de archivo', () => {
    expectFileError(
      () =>
        readImportFile(buildXlsx([{ name: 'Productos', rows: [[...PRODUCT_HEADERS, 'Extra']] }])),
      'HEADER_MISMATCH',
    );
  });

  it('sin la hoja Productos es error; sin Compatibilidad es válido', () => {
    expectFileError(
      () => readImportFile(buildXlsx([{ name: 'Otra', rows: [PRODUCT_HEADERS] }])),
      'MISSING_SHEET',
    );
    expect(readImportFile(buildXlsx([productsSheet()])).compatibility).toBeNull();
  });

  it('la hoja Compatibilidad, si está, también se valida', () => {
    const ok = readImportFile(
      buildXlsx([productsSheet(), { name: 'Compatibilidad', rows: [COMPAT_HEADERS] }]),
    );
    expect(ok.compatibility).toEqual([]);
    const renamed = [...COMPAT_HEADERS];
    renamed[3] = 'Desde';
    expectFileError(
      () =>
        readImportFile(buildXlsx([productsSheet(), { name: 'Compatibilidad', rows: [renamed] }])),
      'HEADER_MISMATCH',
    );
  });

  it('el CSV usa los mismos encabezados, separado por coma o por punto y coma', () => {
    for (const sep of [',', ';'] as const) {
      const csv = utf8(`${csvLine(PRODUCT_HEADERS, sep)}\r\nFICT-1${sep}OEM-1\r\n`);
      const file = readImportFile(csv);
      expect(file.format).toBe('csv');
      expect(file.products[0]!.cells.slice(0, 2).map((c) => c?.text)).toEqual(['FICT-1', 'OEM-1']);
    }
    const renamed = [...PRODUCT_HEADERS];
    renamed[0] = 'Codigo';
    expectFileError(() => readImportFile(utf8(csvLine(renamed))), 'HEADER_MISMATCH');
  });
});
