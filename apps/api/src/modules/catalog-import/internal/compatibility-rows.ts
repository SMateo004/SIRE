import { cleanText, COMPATIBILITY_COLUMNS, COMPATIBILITY_SHEET } from './columns.js';
import type { NormalizedProductRow } from './normalize-row.js';
import type { SheetRow } from './sheet.js';
import { normalizeImportCode, type RowIssue, type RowIssueCode } from './validate-rows.js';

// Hoja Compatibilidad (PD-14). La estructura del vehículo es la de la decisión 26, sin confirmar por
// el dueño: marca, modelo y años [SUPUESTO]. El rango de años es la «generación» del vehículo: así
// dos rangos del mismo modelo son vehículos distintos sin cambiar la clave natural de `vehicle`.

type CompatibilityKey = (typeof COMPATIBILITY_COLUMNS)[number]['key'];

export type NormalizedCompatibilityRow = { readonly rowNumber: number } & {
  readonly [K in CompatibilityKey]: string | null;
};

/** Un vehículo compatible ya validado, como se guarda en la fila del producto. */
export interface VehicleFit {
  readonly make: string;
  readonly model: string;
  readonly yearFrom: number;
  readonly yearTo: number;
  readonly notes: string | null;
}

type VehicleIdentity = Pick<VehicleFit, 'make' | 'model' | 'yearFrom' | 'yearTo'>;

export function normalizeCompatibilityRow(row: SheetRow): NormalizedCompatibilityRow {
  const values = {} as Record<CompatibilityKey, string | null>;
  COMPATIBILITY_COLUMNS.forEach((column, i) => {
    const cell = row.cells[i];
    // Una fórmula sin valor o un error de Excel en esta hoja solo puede estar en las columnas de
    // estado, que no se leen; en las demás cuenta como vacía y la validación lo dice.
    const value =
      cell && cell.kind !== 'formula-without-value' && cell.kind !== 'error'
        ? cleanText(cell.text)
        : '';
    values[column.key] = value === '' ? null : value;
  });
  return { rowNumber: row.rowNumber, ...values };
}

/** El rango como lo guarda `vehicle.generation`: «2008-2013», o «2010» si es un solo año. */
export function yearRange(v: Pick<VehicleFit, 'yearFrom' | 'yearTo'>): string {
  return v.yearFrom === v.yearTo ? String(v.yearFrom) : `${v.yearFrom}-${v.yearTo}`;
}

export function vehicleLabel(v: VehicleIdentity): string {
  return `${v.make} ${v.model} ${yearRange(v)}`;
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Igual que `vehicle.natural_key`: lower(immutable_unaccent(marca|modelo|generación|motor)), con el
 * rango como generación y sin motor.
 */
export function vehicleKey(v: VehicleIdentity): string {
  return `${fold(v.make)}|${fold(v.model)}|${yearRange(v)}|`;
}

const YEAR = /^\d{4}$/;
const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

/**
 * Valida la hoja contra los productos del archivo. Cada fila se asigna a un producto por su código
 * interno, OEM o de proveedor; uno que no está o que tienen varios productos (Q-2) es error. Un mismo
 * vehículo repetido para el mismo producto cuenta una vez (IMP-22).
 */
export function validateCompatibilityRows(
  rows: readonly NormalizedCompatibilityRow[],
  products: readonly NormalizedProductRow[],
): { issues: RowIssue[]; byProductRow: Map<number, VehicleFit[]> } {
  const issues: RowIssue[] = [];
  const issue = (
    row: NormalizedCompatibilityRow,
    field: CompatibilityKey,
    code: RowIssueCode,
    message: string,
  ) =>
    issues.push({
      sheet: COMPATIBILITY_SHEET,
      rowNumber: row.rowNumber,
      field,
      severity: 'ERROR',
      code,
      message,
    });

  const byCode = new Map<string, Set<number>>();
  for (const product of products) {
    for (const code of [product.internalCode, product.oem, product.supplierCode]) {
      if (!code) continue;
      const key = normalizeImportCode(code);
      if (key === '') continue;
      byCode.set(key, (byCode.get(key) ?? new Set()).add(product.rowNumber));
    }
  }

  const byProductRow = new Map<number, VehicleFit[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.productCode) {
      issue(row, 'productCode', 'MISSING_CODE', 'Falta el código del producto.');
      continue;
    }
    if (row.productCode.toUpperCase().startsWith('EJEMPLO')) {
      issue(row, 'productCode', 'EXAMPLE_ROW', 'Es una fila de ejemplo de la plantilla: bórrala.');
      continue;
    }
    const owners = byCode.get(normalizeImportCode(row.productCode));
    if (!owners) {
      issue(
        row,
        'productCode',
        'COMPATIBILITY_PRODUCT_NOT_FOUND',
        `Ningún producto de la hoja Productos tiene el código ${row.productCode}.`,
      );
      continue;
    }
    if (owners.size > 1) {
      issue(
        row,
        'productCode',
        'COMPATIBILITY_AMBIGUOUS_CODE',
        `Varios productos tienen el código ${row.productCode}: usa el código interno.`,
      );
      continue;
    }
    if (!row.vehicleBrand || !row.model) {
      issue(
        row,
        row.vehicleBrand ? 'model' : 'vehicleBrand',
        'MISSING_VEHICLE',
        'Falta la marca o el modelo del vehículo.',
      );
      continue;
    }
    const from = row.yearFrom;
    const to = row.yearTo ?? row.yearFrom;
    const yearFrom = from && YEAR.test(from) ? Number(from) : NaN;
    const yearTo = to && YEAR.test(to) ? Number(to) : NaN;
    if (
      !(yearFrom >= MIN_YEAR && yearFrom <= MAX_YEAR) ||
      !(yearTo >= yearFrom && yearTo <= MAX_YEAR)
    ) {
      issue(
        row,
        'yearFrom',
        'INVALID_YEARS',
        `Los años tienen que ser de 4 cifras, entre ${MIN_YEAR} y ${MAX_YEAR}, y «Año hasta» no puede ser menor que «Año desde».`,
      );
      continue;
    }
    const productRow = [...owners][0]!;
    const fit: VehicleFit = {
      make: row.vehicleBrand,
      model: row.model,
      yearFrom,
      yearTo,
      notes: row.notes,
    };
    const key = `${productRow}|${vehicleKey(fit)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    byProductRow.set(productRow, [...(byProductRow.get(productRow) ?? []), fit]);
  }
  return { issues, byProductRow };
}
