import { describe, expect, it } from 'vitest';
import { buildXlsx, csvLine, utf8, type CellSpec } from '../../testing/xlsx-builder.js';
import {
  COMPATIBILITY_COLUMNS,
  IMPORT_ISSUE_CODES,
  normalizeCode,
  PRODUCT_COLUMNS,
  readImportFile,
  validateImportFile,
  type ImportIssue,
} from './index.js';

// Bloque C del importador (docs/plan-importador.md): IMP-07, IMP-08, IMP-10a e IMP-11, sin base de
// datos. Las reglas son las de la hoja Validación de la plantilla, más las decisiones del responsable
// del 2026-11-16 [SUPUESTO]: duplicados normalizados, texto numérico aceptado sin coma decimal y
// moneda sin distinguir mayúsculas.

const PRODUCT_HEADERS: string[] = PRODUCT_COLUMNS.map((c) => c.header);
const COMPAT_HEADERS: string[] = COMPATIBILITY_COLUMNS.map((c) => c.header);

type ProductField = (typeof PRODUCT_COLUMNS)[number]['key'];

/** Una fila válida de Productos, con los campos que se quieran cambiar. */
function product(overrides: Partial<Record<ProductField, CellSpec>> = {}): CellSpec[] {
  const base: Record<ProductField, CellSpec> = {
    internalCode: 'FICT-1',
    oem: 'OEM-FICT-1',
    supplierCode: null,
    name: 'Repuesto ficticio',
    brand: 'Marca Ficticia',
    category: 'Categoría Falsa',
    vehicles: null,
    location: 'Z-00-0',
    quantity: 3,
    unitCost: 1.23,
    currency: 'BOB',
    notes: null,
  };
  const row = { ...base, ...overrides };
  return PRODUCT_COLUMNS.map((c) => row[c.key]);
}

function validateXlsx(products: CellSpec[][], compat?: CellSpec[][]) {
  const sheets = [{ name: 'Productos', rows: [PRODUCT_HEADERS, ...products] }];
  if (compat) sheets.push({ name: 'Compatibilidad', rows: [COMPAT_HEADERS, ...compat] });
  return validateImportFile(readImportFile(buildXlsx(sheets)));
}

/** Una celda de la fila como texto de CSV. */
const asCsvText = (cell: CellSpec): string =>
  typeof cell === 'string' || typeof cell === 'number' ? String(cell) : '';

const codesOf = (issues: readonly ImportIssue[]) =>
  issues.map((i) => [i.sheet, i.rowNumber, i.column, i.code] as const);

describe('IMP-11: reporte en memoria', () => {
  it('1.000 filas con 3 malas dan exactamente 3 incidencias, ordenadas por fila', () => {
    const rows = Array.from({ length: 1_000 }, (_, i) => product({ internalCode: `F-${i}` }));
    rows[700] = product({ internalCode: 'F-700', name: null });
    rows[10] = product({ internalCode: 'F-10', location: null });
    rows[400] = product({ internalCode: 'F-400', currency: 'USD' });
    const report = validateXlsx(rows);
    expect(codesOf(report.issues)).toEqual([
      ['Productos', 12, 'H', 'LOCATION_REQUIRED'],
      ['Productos', 402, 'K', 'INVALID_CURRENCY'],
      ['Productos', 702, 'D', 'MISSING_NAME'],
    ]);
    expect(report.products).toHaveLength(1_000);
    expect(report.products.filter((p) => !p.valid).map((p) => p.rowNumber)).toEqual([12, 402, 702]);
    for (const issue of report.issues) {
      expect(issue.severity).toBe('error');
      expect(issue.message).not.toBe('');
    }
  });

  it('los códigos de incidencia son estables', () => {
    expect(IMPORT_ISSUE_CODES).toEqual([
      'FORMULA_WITHOUT_VALUE',
      'CELL_ERROR',
      'EXAMPLE_ROW',
      'MISSING_CODE',
      'MISSING_NAME',
      'DUPLICATE_INTERNAL_CODE',
      'LOCATION_REQUIRED',
      'QUANTITY_REQUIRED',
      'QUANTITY_NOT_A_NUMBER',
      'QUANTITY_NOT_INTEGER',
      'QUANTITY_NEGATIVE',
      'QUANTITY_OUT_OF_RANGE',
      'QUANTITY_THOUSANDS_SEPARATOR',
      'COST_REQUIRED',
      'COST_NOT_A_NUMBER',
      'COST_NOT_POSITIVE',
      'COST_OUT_OF_RANGE',
      'DECIMAL_COMMA',
      'INVALID_CURRENCY',
      'COMPAT_MISSING_CODE',
      'COMPAT_CODE_NOT_FOUND',
      'COMPAT_CODE_AMBIGUOUS',
    ]);
  });

  it('una fórmula sin valor y un error de Excel se reportan en su columna', () => {
    const report = validateXlsx([
      product({
        unitCost: { formula: 'NOW()' },
        notes: { formula: '1/0', value: '#DIV/0!', type: 'e' },
      }),
    ]);
    expect(codesOf(report.issues)).toEqual([
      ['Productos', 2, 'J', 'FORMULA_WITHOUT_VALUE'],
      ['Productos', 2, 'L', 'CELL_ERROR'],
    ]);
  });
});

describe('IMP-07: códigos, nombre y filas de ejemplo', () => {
  it('sin ninguno de los tres códigos o sin nombre es error', () => {
    const report = validateXlsx([
      product({ internalCode: null, oem: null, supplierCode: null }),
      product({ internalCode: null, oem: null, supplierCode: 'PROV-1' }),
      product({ internalCode: 'FICT-3', name: '   ' }),
    ]);
    expect(codesOf(report.issues)).toEqual([
      ['Productos', 2, 'A', 'MISSING_CODE'],
      ['Productos', 4, 'D', 'MISSING_NAME'],
    ]);
  });

  it('una fila de ejemplo es error, sin importar mayúsculas, y no se valida lo demás', () => {
    const report = validateXlsx([
      product({ internalCode: 'EJEMPLO-001', location: null }),
      product({ internalCode: 'ejemplo-9' }),
      product({ internalCode: 'FICT-EJEMPLO' }),
    ]);
    expect(codesOf(report.issues)).toEqual([
      ['Productos', 2, 'A', 'EXAMPLE_ROW'],
      ['Productos', 3, 'A', 'EXAMPLE_ROW'],
    ]);
  });

  it('A-1, a 1 y A1 son el mismo código interno: se marcan las tres filas', () => {
    const report = validateXlsx([
      product({ internalCode: 'A-1' }),
      product({ internalCode: 'B-2' }),
      product({ internalCode: 'a 1' }),
      product({ internalCode: 'A1' }),
    ]);
    expect(codesOf(report.issues)).toEqual([
      ['Productos', 2, 'A', 'DUPLICATE_INTERNAL_CODE'],
      ['Productos', 4, 'A', 'DUPLICATE_INTERNAL_CODE'],
      ['Productos', 5, 'A', 'DUPLICATE_INTERNAL_CODE'],
    ]);
    expect(report.issues[0]!.message).toContain('A-1 y A1 son el mismo código');
    expect(report.issues[0]!.message).toContain('4');
    expect(report.issues[0]!.message).toContain('5');
  });

  it('el mismo OEM o código de proveedor en varias filas está permitido', () => {
    const report = validateXlsx([
      product({ internalCode: 'FICT-1', oem: 'OEM-X', supplierCode: 'P-1' }),
      product({ internalCode: 'FICT-2', oem: 'OEM-X', supplierCode: 'P-1' }),
    ]);
    expect(report.issues).toEqual([]);
  });

  it.each([
    ['A-1', 'A1'],
    ['a 1', 'A1'],
    [' 0 986-AF/01.43 ', '0986AF0143'],
    ['a\tb\nc', 'ABC'],
    ['bujía-ñ', 'BUJÍAÑ'],
    ['x_y+z', 'X_Y+Z'],
  ])('normalizeCode(%j) da %j, como normalize_code de la migración 0013', (raw, expected) => {
    expect(normalizeCode(raw)).toBe(expected);
  });
});

describe('IMP-08: ubicación, cantidad, costo y moneda', () => {
  it.each<[string, Partial<Record<ProductField, CellSpec>>, string, string]>([
    ['sin ubicación', { location: null }, 'H', 'LOCATION_REQUIRED'],
    ['sin cantidad', { quantity: null }, 'I', 'QUANTITY_REQUIRED'],
    ['cantidad que no es número', { quantity: 'tres' }, 'I', 'QUANTITY_NOT_A_NUMBER'],
    ['cantidad con decimales', { quantity: 2.5 }, 'I', 'QUANTITY_NOT_INTEGER'],
    ['cantidad negativa', { quantity: -1 }, 'I', 'QUANTITY_NEGATIVE'],
    ['cantidad enorme', { quantity: 1e12 }, 'I', 'QUANTITY_OUT_OF_RANGE'],
    ['sin costo', { unitCost: null }, 'J', 'COST_REQUIRED'],
    ['costo que no es número', { unitCost: 'abc' }, 'J', 'COST_NOT_A_NUMBER'],
    ['costo cero', { unitCost: 0 }, 'J', 'COST_NOT_POSITIVE'],
    ['costo negativo', { unitCost: -1 }, 'J', 'COST_NOT_POSITIVE'],
    ['costo que redondea a cero', { unitCost: 0.00004 }, 'J', 'COST_NOT_POSITIVE'],
    ['costo enorme', { unitCost: 1e13 }, 'J', 'COST_OUT_OF_RANGE'],
    ['moneda USD', { currency: 'USD' }, 'K', 'INVALID_CURRENCY'],
    ['sin moneda', { currency: null }, 'K', 'INVALID_CURRENCY'],
  ])('%s es error', (_label, overrides, column, code) => {
    expect(codesOf(validateXlsx([product(overrides)]).issues)).toEqual([
      ['Productos', 2, column, code],
    ]);
  });

  it('cantidad 0 es válida y la moneda bob se guarda como BOB', () => {
    const report = validateXlsx([product({ quantity: 0, currency: ' bob ' })]);
    expect(report.issues).toEqual([]);
    expect(report.products[0]).toMatchObject({ quantity: '0', currency: 'BOB', valid: true });
  });

  it('texto numérico se acepta en xlsx: "5" y "12.5"', () => {
    const report = validateXlsx([product({ quantity: '5', unitCost: '12.5' })]);
    expect(report.issues).toEqual([]);
    expect(report.products[0]).toMatchObject({ quantity: '5', unitCost: '12.5000' });
  });

  it.each([['12,5'], ['1.234,56'], ['1,234.56']])(
    'el costo %s es ambiguo: error que pide punto decimal, en xlsx y en CSV',
    (raw) => {
      const xlsx = validateXlsx([product({ unitCost: raw })]);
      expect(codesOf(xlsx.issues)).toEqual([['Productos', 2, 'J', 'DECIMAL_COMMA']]);
      expect(xlsx.issues[0]!.message).toContain('punto');
      expect(xlsx.products[0]!.unitCost).toBeNull();

      const row = product({ unitCost: raw }).map(asCsvText);
      const csv = validateImportFile(
        readImportFile(utf8([csvLine(PRODUCT_HEADERS), csvLine(row)].join('\r\n'))),
      );
      expect(codesOf(csv.issues)).toEqual([['Productos', 2, 'J', 'DECIMAL_COMMA']]);
    },
  );

  it.each([['1,5'], ['1.000,0']])('la cantidad %s también pide punto decimal', (raw) => {
    expect(codesOf(validateXlsx([product({ quantity: raw })]).issues)).toEqual([
      ['Productos', 2, 'I', 'DECIMAL_COMMA'],
    ]);
  });

  // Con punto y tres decimales, la cantidad se lee igual como miles que como decimal: 1.000 puede ser
  // mil o uno, y 2.500, dos mil quinientos o dos y medio.
  it.each([
    ['1.000', '1000'],
    ['2.500', '2500'],
  ])('la cantidad %s es ambigua: error que pide escribirla sin separador', (raw, plain) => {
    const xlsx = validateXlsx([product({ quantity: raw })]);
    expect(codesOf(xlsx.issues)).toEqual([['Productos', 2, 'I', 'QUANTITY_THOUSANDS_SEPARATOR']]);
    expect(xlsx.issues[0]!.message).toContain(`sin separador: ${plain}`);
    expect(xlsx.products[0]!.quantity).toBeNull();

    const row = product({ quantity: raw }).map(asCsvText);
    const csv = validateImportFile(
      readImportFile(utf8([csvLine(PRODUCT_HEADERS), csvLine(row)].join('\r\n'))),
    );
    expect(codesOf(csv.issues)).toEqual([['Productos', 2, 'I', 'QUANTITY_THOUSANDS_SEPARATOR']]);
  });

  it.each([['2.5'], ['2.50'], ['2.5000']])(
    'la cantidad %s, sin tres decimales exactos, sigue siendo un decimal que no es entero',
    (raw) => {
      expect(codesOf(validateXlsx([product({ quantity: raw })]).issues)).toEqual([
        ['Productos', 2, 'I', 'QUANTITY_NOT_INTEGER'],
      ]);
    },
  );

  it('el costo 12.500 sigue siendo válido: la regla de los tres decimales es solo de la cantidad', () => {
    const report = validateXlsx([product({ unitCost: '12.500' })]);
    expect(report.issues).toEqual([]);
    expect(report.products[0]).toMatchObject({ unitCost: '12.5000' });
  });

  it('una fila del CSV con todo en texto queda válida y con los mismos valores', () => {
    const row = product({ quantity: 7, unitCost: 4.56 }).map(asCsvText);
    const csv = validateImportFile(
      readImportFile(utf8([csvLine(PRODUCT_HEADERS), csvLine(row)].join('\r\n'))),
    );
    expect(csv.issues).toEqual([]);
    expect(csv.products[0]).toMatchObject({ quantity: '7', unitCost: '4.5600', currency: 'BOB' });
  });
});

describe('IMP-10a: código de la hoja Compatibilidad (Q-2)', () => {
  const compat = (code: CellSpec): CellSpec[] => [
    code,
    'Marca Inventada',
    'Modelo Uno',
    2001,
    2005,
  ];

  it('un OEM compartido por dos productos se rechaza y no se asigna a ninguno', () => {
    const report = validateXlsx(
      [
        product({ internalCode: 'FICT-1', oem: 'OEM-X' }),
        product({ internalCode: 'FICT-2', oem: 'oem x' }),
      ],
      [compat('OEM-X')],
    );
    expect(codesOf(report.issues)).toEqual([['Compatibilidad', 2, 'A', 'COMPAT_CODE_AMBIGUOUS']]);
    expect(report.issues[0]!.message).toContain('código interno');
    expect(report.compatibility[0]).toMatchObject({ productRowNumber: null, valid: false });
  });

  it('se busca en los tres códigos, normalizados; un código que no existe es error', () => {
    const report = validateXlsx(
      [product({ internalCode: 'FICT-1', oem: 'OEM-1', supplierCode: 'PROV-1' })],
      [compat('fict 1'), compat('OEM1'), compat('prov-1'), compat('NO-EXISTE'), compat(null)],
    );
    expect(codesOf(report.issues)).toEqual([
      ['Compatibilidad', 5, 'A', 'COMPAT_CODE_NOT_FOUND'],
      ['Compatibilidad', 6, 'A', 'COMPAT_MISSING_CODE'],
    ]);
    expect(report.compatibility.slice(0, 3).map((c) => c.productRowNumber)).toEqual([2, 2, 2]);
  });

  it('la fila de ejemplo de Compatibilidad es error de ejemplo', () => {
    const report = validateXlsx([product()], [compat('EJEMPLO-001')]);
    expect(codesOf(report.issues)).toEqual([['Compatibilidad', 2, 'A', 'EXAMPLE_ROW']]);
  });
});
