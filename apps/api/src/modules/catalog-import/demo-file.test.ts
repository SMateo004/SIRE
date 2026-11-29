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
});
