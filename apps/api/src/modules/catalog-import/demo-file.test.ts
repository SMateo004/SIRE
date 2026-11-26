import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  normalizeCompatibilityRow,
  validateCompatibilityRows,
} from './internal/compatibility-rows.js';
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
  // Las dos hojas, como la validación en seco.
  const validate = (name: string) => {
    const file = xlsx(name);
    const rows = file.products.map(normalizeProductRow);
    const compatibility = validateCompatibilityRows(
      (file.compatibility ?? []).map(normalizeCompatibilityRow),
      rows,
    );
    return {
      file,
      rows,
      compatibility,
      issues: [...validateProductRows(rows), ...compatibility.issues],
    };
  };

  it('la importación corregida (Excel de la plantilla) valida sin errores: 10 productos con sus vehículos', () => {
    const { file, rows, compatibility, issues } = validate('importacion-corregida.xlsx');
    expect(file.format).toBe('xlsx');
    expect(rows).toHaveLength(10);
    expect(issues.filter((issue) => issue.severity === 'ERROR')).toEqual([]);
    // 11 filas de Compatibilidad: IMP-001 tiene dos vehículos.
    expect([...compatibility.byProductRow.values()].flat()).toHaveLength(11);
    expect(compatibility.byProductRow.get(9)).toEqual([
      { make: 'Toyota', model: 'Corolla', yearFrom: 2008, yearTo: 2013, notes: null },
    ]);
  });

  it('la importación con errores muestra cada error a propósito en su fila, en las dos hojas', () => {
    const { issues } = validate('importacion-con-errores.xlsx');
    const codes = (severity: string) =>
      [...new Set(issues.filter((i) => i.severity === severity).map((i) => i.code))].sort();
    expect(codes('ERROR')).toEqual([
      'COMPATIBILITY_AMBIGUOUS_CODE',
      'COMPATIBILITY_PRODUCT_NOT_FOUND',
      'DUPLICATE_INTERNAL_CODE',
      'EXAMPLE_ROW',
      'INVALID_COST',
      'INVALID_CURRENCY',
      'INVALID_QUANTITY',
      'INVALID_YEARS',
      'MISSING_LOCATION',
    ]);
    expect(
      issues
        .filter((i) => i.sheet === 'Compatibilidad' && i.code === 'EXAMPLE_ROW')
        .map((i) => i.rowNumber),
    ).toEqual([2, 3]);
    expect(codes('WARNING')).toContain('COMPATIBILITY_NOT_IMPORTED');
  });
});
