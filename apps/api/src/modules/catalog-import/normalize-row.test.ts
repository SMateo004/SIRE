import { describe, expect, it } from 'vitest';
import { buildXlsx, csvLine, utf8, type CellSpec } from '../../testing/xlsx-builder.js';
import { normalizeProductRow, PRODUCT_COLUMNS, readImportFile } from './index.js';

// IMP-06: normalización de celdas (docs/plan-importador.md, Q-5 con 4 decimales; mitad hacia arriba desde C-6, 2026-11-18).

const HEADERS = PRODUCT_COLUMNS.map((c) => c.header);

function rowWith(overrides: Record<number, CellSpec>): CellSpec[] {
  const row: CellSpec[] = Array.from({ length: 12 }, () => null);
  row[0] = 'FICT-1';
  for (const [index, value] of Object.entries(overrides)) row[Number(index)] = value;
  return row;
}

const normalizedXlsx = (rows: CellSpec[][]) =>
  readImportFile(buildXlsx([{ name: 'Productos', rows: [HEADERS, ...rows] }])).products.map(
    normalizeProductRow,
  );

describe('IMP-06: normalización', () => {
  it.each([
    ['4.5599999999999996', '4.5600'],
    ['1.23445', '1.2345'],
    ['1.23455', '1.2346'],
    ['1.23465', '1.2347'],
    ['0.00005', '0.0001'],
    ['0.00015', '0.0002'],
    ['1.5E-3', '0.0015'],
    ['12', '12.0000'],
  ])('el costo %s se guarda como %s (4 decimales, mitad hacia arriba, C-6)', (raw, expected) => {
    const [row] = normalizedXlsx([rowWith({ 9: { raw: `<c r="J2"><v>${raw}</v></c>` } })]);
    expect(row!.unitCost).toBe(expected);
    expect(row!.unitCostRaw).toBe(raw);
  });

  it('un costo que no es un número queda sin valor y conserva el texto para el reporte', () => {
    const [row] = normalizedXlsx([rowWith({ 9: '4,56' })]);
    expect(row!.unitCost).toBeNull();
    expect(row!.unitCostRaw).toBe('4,56');
  });

  it('el texto queda sin espacios sobrantes, también los no separables', () => {
    const [row] = normalizedXlsx([rowWith({ 3: '  Filtro   de   aceite\t', 4: '   ' })]);
    expect(row!.name).toBe('Filtro de aceite');
    expect(row!.brand).toBeNull();
  });

  it('la celda con fórmula usa su valor guardado', () => {
    const [row] = normalizedXlsx([rowWith({ 8: { formula: 'A1*2', value: '6' } })]);
    expect(row!.quantity).toBe('6');
    expect(row!.cellIssues).toEqual([]);
  });

  it('una fórmula sin valor guardado queda marcada en su celda', () => {
    const [row] = normalizedXlsx([rowWith({ 9: { formula: 'NOW()' } })]);
    expect(row!.unitCost).toBeNull();
    expect(row!.cellIssues).toEqual([{ column: 'J', code: 'FORMULA_WITHOUT_VALUE' }]);
  });

  it('las filas vacías se saltan y el número de fila es el de Excel', () => {
    const products = readImportFile(
      buildXlsx([
        {
          name: 'Productos',
          rows: [HEADERS, rowWith({ 0: 'A-1' }), [null, '   '], [], rowWith({ 0: 'A-5' })],
        },
      ]),
    ).products.map(normalizeProductRow);
    expect(products.map((p) => [p.rowNumber, p.internalCode])).toEqual([
      [2, 'A-1'],
      [5, 'A-5'],
    ]);
  });

  it('en CSV también: las líneas vacías cuentan como filas de Excel', () => {
    const csv = utf8([csvLine(HEADERS), 'A-1,,,"Nombre, con coma"', '', ' , ', 'A-5'].join('\r\n'));
    const products = readImportFile(csv).products.map(normalizeProductRow);
    expect(products.map((p) => [p.rowNumber, p.internalCode, p.name])).toEqual([
      [2, 'A-1', 'Nombre, con coma'],
      [5, 'A-5', null],
    ]);
  });
});
