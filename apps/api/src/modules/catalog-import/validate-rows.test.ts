import { describe, expect, it } from 'vitest';
import { normalizeProductRow } from './internal/normalize-row.js';
import type { SheetRow } from './internal/sheet.js';
import { normalizeImportCode, validateProductRows } from './internal/validate-rows.js';

// IMP-07, IMP-08 e IMP-11: validación fila por fila, sin base de datos. Cada incidencia trae hoja,
// fila, campo, severidad, un código estable y el mensaje en español.

const COLUMNS = [
  'internalCode',
  'oem',
  'supplierCode',
  'name',
  'brand',
  'category',
  'vehicles',
  'location',
  'quantity',
  'unitCost',
  'currency',
  'notes',
] as const;
type Cells = Partial<Record<(typeof COLUMNS)[number], string | undefined>>;

const GOOD: Cells = {
  internalCode: 'FA-100',
  name: 'Filtro de aceite',
  location: 'A-1',
  quantity: '4',
  unitCost: '35.5',
  currency: 'BOB',
};

let nextRow = 2;
function row(cells: Cells): SheetRow {
  return {
    rowNumber: nextRow++,
    cells: COLUMNS.map((key) => {
      const text = cells[key];
      return text === undefined ? undefined : { kind: 'text', text };
    }),
  } as unknown as SheetRow;
}
const rows = (...list: Cells[]) => list.map((c) => normalizeProductRow(row(c)));
const codes = (list: Cells[]) =>
  validateProductRows(rows(...list)).map((i) => [i.severity, i.code, i.field]);

describe('validación de filas del importador', () => {
  it('una fila completa no tiene incidencias', () => {
    expect(validateProductRows(rows(GOOD))).toEqual([]);
  });

  it('sin ninguno de los tres códigos, sin nombre: error', () => {
    expect(codes([{ ...GOOD, internalCode: undefined, name: undefined }])).toEqual([
      ['ERROR', 'MISSING_CODE', 'internalCode'],
      ['ERROR', 'MISSING_NAME', 'name'],
    ]);
    // Con solo el OEM o solo el del proveedor alcanza.
    expect(codes([{ ...GOOD, internalCode: undefined, oem: '90915-YZZE1' }])).toEqual([]);
    expect(codes([{ ...GOOD, internalCode: undefined, supplierCode: 'P-1' }])).toEqual([]);
  });

  it('código interno repetido en el archivo: se marcan todas las filas, normalizado; un OEM repetido se permite', () => {
    const issues = validateProductRows(
      rows(
        { ...GOOD, internalCode: 'fa 100', oem: 'X1' },
        { ...GOOD, internalCode: 'FA-101', oem: 'X1' },
        { ...GOOD, internalCode: 'FA100' },
      ),
    );
    expect(issues.map((i) => [i.code, i.rowNumber])).toEqual([
      ['DUPLICATE_INTERNAL_CODE', issues[0]!.rowNumber],
      ['DUPLICATE_INTERNAL_CODE', issues[1]!.rowNumber],
    ]);
    expect(issues[1]!.rowNumber - issues[0]!.rowNumber).toBe(2);
    expect(issues[0]!.message).toContain('FA100');
  });

  it('un código sin letras ni números es error: la base lo rechazaría al aplicar', () => {
    expect(codes([{ ...GOOD, oem: ' - / . ' }])).toEqual([['ERROR', 'INVALID_CODE', 'oem']]);
  });

  it('una fila EJEMPLO de la plantilla es error', () => {
    expect(codes([{ ...GOOD, internalCode: 'EJEMPLO-001' }])).toEqual([
      ['ERROR', 'EXAMPLE_ROW', 'internalCode'],
    ]);
    expect(codes([{ ...GOOD, internalCode: undefined, oem: 'ejemplo-2' }])).toEqual([
      ['ERROR', 'EXAMPLE_ROW', 'oem'],
    ]);
  });

  it('ubicación, cantidad, costo y moneda (los casos de la hoja Validación)', () => {
    expect(codes([{ ...GOOD, location: undefined }])).toEqual([
      ['ERROR', 'MISSING_LOCATION', 'location'],
    ]);
    // Un solo largo de ubicación en todo el sistema (LOCATION_MAX_LENGTH, 60).
    expect(codes([{ ...GOOD, location: 'A'.repeat(60) }])).toEqual([]);
    expect(codes([{ ...GOOD, location: 'A'.repeat(61) }])).toEqual([
      ['ERROR', 'LOCATION_TOO_LONG', 'location'],
    ]);
    for (const quantity of ['-1', '1.5', 'dos', undefined]) {
      expect(codes([{ ...GOOD, quantity }]), String(quantity)).toEqual([
        ['ERROR', 'INVALID_QUANTITY', 'quantity'],
      ]);
    }
    expect(codes([{ ...GOOD, quantity: '0' }])).toEqual([]);
    for (const unitCost of ['0', '0.00001', '-3', 'abc', undefined]) {
      expect(codes([{ ...GOOD, unitCost }]), String(unitCost)).toEqual([
        ['ERROR', 'INVALID_COST', 'unitCost'],
      ]);
    }
    for (const currency of ['USD', '', undefined, 'Bs']) {
      expect(codes([{ ...GOOD, currency }]), String(currency)).toEqual([
        ['ERROR', 'INVALID_CURRENCY', 'currency'],
      ]);
    }
    expect(codes([{ ...GOOD, currency: 'bob' }])).toEqual([]);
  });

  it('una celda con error o fórmula sin valor es error de esa celda', () => {
    const bad = {
      rowNumber: 99,
      cells: COLUMNS.map((key) =>
        key === 'brand'
          ? { kind: 'error', text: '#REF!' }
          : GOOD[key] === undefined
            ? undefined
            : { kind: 'text', text: GOOD[key] },
      ),
    } as unknown as SheetRow;
    expect(validateProductRows([normalizeProductRow(bad)]).map((i) => [i.code, i.field])).toEqual([
      ['CELL_ERROR', 'brand'],
    ]);
  });

  it('vehículos compatibles: advertencia, no se importan hasta confirmar la estructura (P-1)', () => {
    expect(codes([{ ...GOOD, vehicles: 'Toyota, Corolla, 2010-2015' }])).toEqual([
      ['WARNING', 'COMPATIBILITY_NOT_IMPORTED', 'vehicles'],
    ]);
  });

  it('1.000 filas con 3 malas dan exactamente 3 incidencias, con su fila de Excel', () => {
    const list: Cells[] = Array.from({ length: 1000 }, (_, i) => ({
      ...GOOD,
      internalCode: `C-${i}`,
    }));
    list[10] = { ...list[10]!, name: undefined };
    list[500] = { ...list[500]!, unitCost: '0' };
    list[999] = { ...list[999]!, location: undefined };
    const parsed = rows(...list);
    const issues = validateProductRows(parsed);
    expect(issues.map((i) => [i.code, i.rowNumber])).toEqual([
      ['MISSING_NAME', parsed[10]!.rowNumber],
      ['INVALID_COST', parsed[500]!.rowNumber],
      ['MISSING_LOCATION', parsed[999]!.rowNumber],
    ]);
    expect(issues.every((i) => i.sheet === 'Productos' && i.message.length > 0)).toBe(true);
  });

  it('los códigos se normalizan como en la base (normalize_code, ADR-027 §2)', () => {
    expect(normalizeImportCode(' fa-100/b. 2 ')).toBe('FA100B2');
  });
});
