import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeProductRow, readImportFile, validateProductRows } from './index.js';

// El archivo de demostración del README (docs/demo/repuestos-demo.csv) sigue siendo válido para el
// importador: si cambian las columnas o las reglas, este test avisa antes que el dueño.

const DEMO = new URL('../../../../../docs/demo/repuestos-demo.csv', import.meta.url);

describe('archivo de demostración', () => {
  it('se lee como CSV y valida sin errores: 24 productos con costo y ubicación', () => {
    const file = readImportFile(readFileSync(DEMO));
    expect(file.format).toBe('csv');
    const rows = file.products.map(normalizeProductRow);
    expect(rows).toHaveLength(24);
    const errors = validateProductRows(rows).filter((issue) => issue.severity === 'ERROR');
    expect(errors).toEqual([]);
    for (const row of rows) {
      expect(row.location).toBeTruthy();
      expect(Number(row.unitCost)).toBeGreaterThan(0);
    }
  });

  // docs/demo-dueno.md: el primer archivo muestra el reporte de errores; el segundo se aplica.
  const xlsx = (name: string) =>
    readImportFile(readFileSync(new URL(`../../../../../docs/demo/${name}`, import.meta.url)));

  it('la importación corregida (Excel de la plantilla) valida sin errores: 10 productos', () => {
    const file = xlsx('importacion-corregida.xlsx');
    expect(file.format).toBe('xlsx');
    const rows = file.products.map(normalizeProductRow);
    expect(rows).toHaveLength(10);
    expect(validateProductRows(rows).filter((issue) => issue.severity === 'ERROR')).toEqual([]);
  });

  it('la importación con errores muestra cada error a propósito en su fila', () => {
    const rows = xlsx('importacion-con-errores.xlsx').products.map(normalizeProductRow);
    const issues = validateProductRows(rows);
    const codes = (severity: string) =>
      [...new Set(issues.filter((i) => i.severity === severity).map((i) => i.code))].sort();
    expect(codes('ERROR')).toEqual([
      'DUPLICATE_INTERNAL_CODE',
      'EXAMPLE_ROW',
      'INVALID_COST',
      'INVALID_CURRENCY',
      'INVALID_QUANTITY',
      'MISSING_LOCATION',
    ]);
    expect(codes('WARNING')).toContain('COMPATIBILITY_NOT_IMPORTED');
  });
});
