import { LOCATION_MAX_LENGTH, parseMoney } from '@sisrep/shared';
import { PRODUCT_COLUMNS, PRODUCTS_SHEET } from './columns.js';
import type { NormalizedProductRow } from './normalize-row.js';

// IMP-07 (C1), IMP-08 (C2) e IMP-11 (C4): reglas por fila sin base de datos (docs/diseno-importador.md,
// "Reglas por fila"). La moneda es solo BOB (decisión 28). Los vehículos compatibles no se importan
// mientras la estructura siga sin confirmar (P-1): la fila se conserva con una advertencia.

export type IssueSeverity = 'ERROR' | 'WARNING';

export const ROW_ISSUE_CODES = [
  'MISSING_CODE',
  'MISSING_NAME',
  'DUPLICATE_INTERNAL_CODE',
  'EXAMPLE_ROW',
  'INVALID_CODE',
  'MISSING_LOCATION',
  'LOCATION_TOO_LONG',
  'INVALID_QUANTITY',
  'INVALID_COST',
  'INVALID_CURRENCY',
  'CELL_ERROR',
  'COMPATIBILITY_NOT_IMPORTED',
  // Hoja Compatibilidad (PD-14).
  'COMPATIBILITY_PRODUCT_NOT_FOUND',
  'COMPATIBILITY_AMBIGUOUS_CODE',
  'MISSING_VEHICLE',
  'INVALID_YEARS',
  // Contra la base (IMP-12).
  'EXISTING_PRODUCT',
  'POSSIBLE_DUPLICATE',
] as const;
export type RowIssueCode = (typeof ROW_ISSUE_CODES)[number];

export interface RowIssue {
  readonly sheet: string;
  readonly rowNumber: number;
  /** Clave de la columna (PRODUCT_COLUMNS), o null si es de la fila entera. */
  readonly field: string | null;
  readonly severity: IssueSeverity;
  readonly code: RowIssueCode;
  readonly message: string;
}

/** Igual que normalize_code() de la base (migración 0013): sin espacios, puntos, barras ni guiones. */
export function normalizeImportCode(code: string): string {
  return code.replace(/[\s./-]/gu, '').toUpperCase();
}

const QUANTITY = /^\d{1,9}$/;

/** La cantidad de la fila si es válida; si no, 0 (la fila ya tiene su INVALID_QUANTITY). */
export function quantityOrZero(quantity: string | null | undefined): string {
  return quantity && QUANTITY.test(quantity) ? quantity : '0';
}

const CODE_FIELDS = ['internalCode', 'oem', 'supplierCode'] as const;
const byColumnLetter = new Map(
  PRODUCT_COLUMNS.map((c, i) => [String.fromCharCode(65 + i), c.key] as const),
);

export function validateProductRows(rows: readonly NormalizedProductRow[]): RowIssue[] {
  const issues: RowIssue[] = [];
  const issue = (
    row: NormalizedProductRow,
    field: string | null,
    code: RowIssueCode,
    message: string,
    severity: IssueSeverity = 'ERROR',
  ) =>
    issues.push({
      sheet: PRODUCTS_SHEET,
      rowNumber: row.rowNumber,
      field,
      severity,
      code,
      message,
    });

  const internal = new Map<string, number>();
  for (const row of rows) {
    if (row.internalCode) {
      const key = normalizeImportCode(row.internalCode);
      internal.set(key, (internal.get(key) ?? 0) + 1);
    }
  }

  for (const row of rows) {
    for (const cell of row.cellIssues) {
      issue(
        row,
        byColumnLetter.get(cell.column) ?? null,
        'CELL_ERROR',
        `La celda ${cell.column}${row.rowNumber} tiene un error o una fórmula sin valor.`,
      );
    }
    if (!CODE_FIELDS.some((f) => row[f])) {
      issue(
        row,
        'internalCode',
        'MISSING_CODE',
        'Falta un código: escribe el código interno, el OEM o el del proveedor.',
      );
    }
    // Un código que solo tiene espacios, puntos, barras o guiones queda vacío al normalizarse: la base
    // lo rechazaría a mitad de la aplicación.
    for (const field of CODE_FIELDS) {
      if (row[field] && normalizeImportCode(row[field]) === '') {
        issue(row, field, 'INVALID_CODE', 'El código no tiene letras ni números.');
      }
    }
    const example = CODE_FIELDS.find((f) => row[f]?.toUpperCase().startsWith('EJEMPLO'));
    if (example) {
      issue(row, example, 'EXAMPLE_ROW', 'Es una fila de ejemplo de la plantilla: bórrala.');
    }
    if (row.internalCode && internal.get(normalizeImportCode(row.internalCode))! > 1) {
      issue(
        row,
        'internalCode',
        'DUPLICATE_INTERNAL_CODE',
        `El código interno ${normalizeImportCode(row.internalCode)} se repite en el archivo.`,
      );
    }
    if (!row.name) issue(row, 'name', 'MISSING_NAME', 'Falta el nombre del producto.');
    if (row.vehicles) {
      issue(
        row,
        'vehicles',
        'COMPATIBILITY_NOT_IMPORTED',
        'Los vehículos de esta columna no se importan: cárgalos en la hoja Compatibilidad, una fila por vehículo.',
        'WARNING',
      );
    }
    if (!row.location) {
      issue(row, 'location', 'MISSING_LOCATION', 'Falta la ubicación: sin ubicación no hay stock.');
    } else if (row.location.length > LOCATION_MAX_LENGTH) {
      issue(
        row,
        'location',
        'LOCATION_TOO_LONG',
        `La ubicación tiene más de ${LOCATION_MAX_LENGTH} caracteres: acórtala (por ejemplo, «A-02-2»).`,
      );
    }
    if (!row.quantity || !QUANTITY.test(row.quantity)) {
      issue(row, 'quantity', 'INVALID_QUANTITY', 'La cantidad tiene que ser un entero, 0 o más.');
    }
    // El costo ya viene con 4 decimales, mitad hacia arriba: 0,00001 queda en 0.
    const cost = row.unitCost === null ? null : parseMoney(row.unitCost);
    if (cost === null || !cost.gt(0)) {
      issue(
        row,
        'unitCost',
        'INVALID_COST',
        'Falta el costo unitario o no es mayor que 0: sin costo no se carga stock.',
      );
    }
    if (row.currency?.toUpperCase() !== 'BOB') {
      issue(row, 'currency', 'INVALID_CURRENCY', 'La moneda tiene que ser BOB.');
    }
  }
  return issues;
}
