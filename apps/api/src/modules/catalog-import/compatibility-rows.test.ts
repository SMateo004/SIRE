import { describe, expect, it } from 'vitest';
import {
  normalizeCompatibilityRow,
  validateCompatibilityRows,
  vehicleKey,
  vehicleLabel,
} from './internal/compatibility-rows.js';
import { normalizeProductRow } from './internal/normalize-row.js';
import type { SheetRow } from './internal/sheet.js';

// Hoja Compatibilidad (PD-14, decisión 26 [SUPUESTO]): una fila por producto y vehículo, con marca,
// modelo y rango de años. Sin base de datos.

const text = (value: string | undefined) =>
  value === undefined ? null : { kind: 'text' as const, text: value };

function productRow(rowNumber: number, internalCode: string, oem?: string, supplier?: string) {
  const cells: SheetRow['cells'] = [
    text(internalCode),
    text(oem),
    text(supplier),
    text(`Repuesto ${internalCode}`),
    ...Array<null>(8).fill(null),
  ];
  return normalizeProductRow({ rowNumber, cells });
}

function compatRow(
  rowNumber: number,
  code: string | undefined,
  make: string | undefined,
  model: string | undefined,
  from: string | undefined,
  to?: string,
  notes?: string,
) {
  return normalizeCompatibilityRow({
    rowNumber,
    cells: [text(code), text(make), text(model), text(from), text(to), text(notes), null, null],
  });
}

const PRODUCTS = [
  productRow(2, 'FIL-001', '90915-YZZE1', 'SAK-C1139'),
  productRow(3, 'FIL-002', '90915-YZZE1', 'BOS-0986'),
  productRow(4, 'AMO-004', '48531-09K30'),
];

describe('hoja Compatibilidad', () => {
  it('asigna cada fila al producto por su código interno, OEM o de proveedor', () => {
    const { issues, byProductRow } = validateCompatibilityRows(
      [
        compatRow(2, 'fil 001', 'Toyota', 'Corolla', '2008', '2013', 'Motor 1.8'),
        compatRow(3, 'SAK-C1139', 'toyota', ' corolla ', '2008', '2013'),
        compatRow(4, '48531 09K30', 'Toyota', 'Hilux', '2005', '2015'),
        compatRow(5, 'AMO-004', 'Toyota', 'Hilux', '2016'),
      ],
      PRODUCTS,
    );
    expect(issues).toEqual([]);
    // La fila 3 es el mismo vehículo de la 2 para el mismo producto: cuenta una vez (IMP-22).
    expect(byProductRow.get(2)).toEqual([
      { make: 'Toyota', model: 'Corolla', yearFrom: 2008, yearTo: 2013, notes: 'Motor 1.8' },
    ]);
    // Sin «Año hasta», es un solo año.
    expect(byProductRow.get(4)).toEqual([
      { make: 'Toyota', model: 'Hilux', yearFrom: 2005, yearTo: 2015, notes: null },
      { make: 'Toyota', model: 'Hilux', yearFrom: 2016, yearTo: 2016, notes: null },
    ]);
  });

  it('rechaza la fila de ejemplo, el código que no está o es ambiguo, el vehículo incompleto y los años inválidos', () => {
    const { issues, byProductRow } = validateCompatibilityRows(
      [
        compatRow(2, 'EJEMPLO-001', 'Marca Inventada', 'Modelo Uno', '2001', '2005'),
        compatRow(3, 'NO-EXISTE', 'Toyota', 'Corolla', '2010'),
        // El OEM 90915-YZZE1 lo tienen dos productos del archivo (Q-2): no se adivina.
        compatRow(4, '90915-YZZE1', 'Toyota', 'Corolla', '2010'),
        compatRow(5, 'FIL-001', undefined, 'Corolla', '2010'),
        compatRow(6, 'FIL-001', 'Toyota', 'Corolla', '2013', '2008'),
        compatRow(7, 'FIL-001', 'Toyota', 'Corolla', '20O8'),
        compatRow(8, 'FIL-001', 'Toyota', 'Corolla', '1850'),
        compatRow(9, undefined, 'Toyota', 'Corolla', '2010'),
      ],
      PRODUCTS,
    );
    expect(issues.map((i) => [i.rowNumber, i.field, i.code, i.severity])).toEqual([
      [2, 'productCode', 'EXAMPLE_ROW', 'ERROR'],
      [3, 'productCode', 'COMPATIBILITY_PRODUCT_NOT_FOUND', 'ERROR'],
      [4, 'productCode', 'COMPATIBILITY_AMBIGUOUS_CODE', 'ERROR'],
      [5, 'vehicleBrand', 'MISSING_VEHICLE', 'ERROR'],
      [6, 'yearFrom', 'INVALID_YEARS', 'ERROR'],
      [7, 'yearFrom', 'INVALID_YEARS', 'ERROR'],
      [8, 'yearFrom', 'INVALID_YEARS', 'ERROR'],
      [9, 'productCode', 'MISSING_CODE', 'ERROR'],
    ]);
    expect(issues.every((i) => i.sheet === 'Compatibilidad')).toBe(true);
    expect(issues[2]!.message).toContain('código interno');
    expect(byProductRow.size).toBe(0);
  });

  it('el vehículo se identifica sin distinguir mayúsculas ni tildes; el rango es parte de su nombre', () => {
    const a = { make: 'Toyota', model: 'Corolla', yearFrom: 2008, yearTo: 2013 };
    expect(vehicleKey(a)).toBe(vehicleKey({ ...a, make: 'TOYOTÁ', model: ' corolla' }));
    expect(vehicleKey(a)).not.toBe(vehicleKey({ ...a, yearTo: 2014 }));
    expect(vehicleLabel(a)).toBe('Toyota Corolla 2008-2013');
    expect(vehicleLabel({ ...a, yearTo: 2008 })).toBe('Toyota Corolla 2008');
  });
});
