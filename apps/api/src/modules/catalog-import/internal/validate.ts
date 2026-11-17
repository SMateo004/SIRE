import { parseDecimal, roundDecimalHalfEven } from '@sisrep/shared';
import { cleanText, COMPATIBILITY_SHEET, PRODUCTS_SHEET } from './columns.js';
import { normalizeCode } from './normalize-code.js';
import {
  IMPORTED_COST_DECIMALS,
  normalizeProductRow,
  type NormalizedProductRow,
} from './normalize-row.js';
import type { ParsedImportFile } from './read-import-file.js';
import { sortIssues, type ImportIssue, type ImportIssueCode, type ImportSheet } from './report.js';

// Bloque C del importador (docs/plan-importador.md): validación fila por fila, sin base de datos.
// IMP-07 e IMP-08 siguen la fórmula de la hoja Validación de la plantilla. Decisiones del responsable
// del proyecto [SUPUESTO, 2026-11-16]:
// - Los códigos internos se comparan normalizados: A-1 y A1 son el mismo código.
// - El texto numérico se acepta en xlsx y CSV, con punto decimal; la coma decimal es ambigua y se
//   rechaza pidiendo punto (12,5; 1.234,56; 1,234.56).
// - La moneda no distingue mayúsculas: bob se guarda como BOB.
// IMP-10a: el código de la hoja Compatibilidad debe apuntar a un solo producto del archivo (Q-2). Las
// columnas de vehículo no se validan todavía (IMP-09 espera la decisión 26).

export interface ValidatedProductRow {
  readonly rowNumber: number;
  readonly internalCode: string | null;
  readonly oem: string | null;
  readonly supplierCode: string | null;
  readonly name: string | null;
  readonly brand: string | null;
  readonly category: string | null;
  readonly vehicles: string | null;
  readonly location: string | null;
  /** Entero sin decimales, o `null` si la celda no es válida. */
  readonly quantity: string | null;
  /** Con 4 decimales (Q-5), o `null` si la celda no es válida. */
  readonly unitCost: string | null;
  readonly currency: 'BOB' | null;
  readonly notes: string | null;
  /** Sin errores en la fila. */
  readonly valid: boolean;
}

export interface ValidatedCompatibilityRow {
  readonly rowNumber: number;
  readonly productCode: string | null;
  /** Fila de Productos a la que apunta el código, si apunta a una sola. */
  readonly productRowNumber: number | null;
  readonly valid: boolean;
}

export interface ImportReport {
  readonly products: ValidatedProductRow[];
  readonly compatibility: ValidatedCompatibilityRow[];
  readonly issues: ImportIssue[];
}

/** Dígitos enteros que admiten las columnas de ADR-004: numeric(14,3) y numeric(18,6). */
const QUANTITY_MAX_INTEGER_DIGITS = 11;
const COST_MAX_INTEGER_DIGITS = 12;

const EXAMPLE_PREFIX = /^ejemplo/i;
/** Número con coma: 12,5 · 1.234,56 · 1,234.56. */
const DECIMAL_COMMA = /^[+-]?\d[\d.,]*$/;
const ZERO = /^-?0\.0+$/;
/** Cantidad con punto y tres decimales: 1.000 puede ser mil o uno (quien revisa, 2026-11-17). */
const THOUSANDS_POINT = /^[+-]?\d+\.\d{3}$/;

const listRows = (rows: readonly number[]): string =>
  rows.length === 1
    ? `la fila ${rows[0]}`
    : `las filas ${rows.slice(0, -1).join(', ')} y ${rows[rows.length - 1]}`;

export function validateImportFile(file: ParsedImportFile): ImportReport {
  const issues: ImportIssue[] = [];
  const add = (
    sheet: ImportSheet,
    rowNumber: number,
    column: string,
    code: ImportIssueCode,
    message: string,
  ) => issues.push({ sheet, rowNumber, column, severity: 'error', code, message });

  const normalized = file.products.map(normalizeProductRow);
  const isExample = (code: string | null) => code !== null && EXAMPLE_PREFIX.test(code);

  // Códigos internos repetidos, comparados normalizados (sin contar las filas de ejemplo).
  const byInternalCode = new Map<string, number[]>();
  for (const row of normalized) {
    if (row.internalCode === null || isExample(row.internalCode)) continue;
    const key = normalizeCode(row.internalCode);
    if (key === '') continue;
    byInternalCode.set(key, [...(byInternalCode.get(key) ?? []), row.rowNumber]);
  }

  const products = normalized.map((row): ValidatedProductRow => {
    const before = issues.length;
    const issue = (column: string, code: ImportIssueCode, message: string) =>
      add(PRODUCTS_SHEET, row.rowNumber, column, code, message);
    const blocked = new Set<string>();
    for (const cell of row.cellIssues) {
      blocked.add(cell.column);
      issue(
        cell.column,
        cell.code,
        cell.code === 'CELL_ERROR'
          ? `La celda ${cell.column}${row.rowNumber} tiene un error de Excel. Corríjalo o escriba el valor.`
          : `La celda ${cell.column}${row.rowNumber} tiene una fórmula sin valor calculado. Abra el ` +
              'archivo en Excel, guárdelo y vuelva a subirlo.',
      );
    }

    let quantity: string | null = null;
    let unitCost: string | null = null;
    let currency: 'BOB' | null = null;

    if (isExample(row.internalCode)) {
      issue(
        'A',
        'EXAMPLE_ROW',
        'Es una fila de ejemplo de la plantilla: bórrela antes de subir el archivo.',
      );
    } else {
      if (row.internalCode === null && row.oem === null && row.supplierCode === null) {
        issue(
          'A',
          'MISSING_CODE',
          'Falta un código: escriba el código interno, el OEM o el del proveedor.',
        );
      }
      if (row.internalCode !== null) {
        const repeated = byInternalCode.get(normalizeCode(row.internalCode)) ?? [];
        if (repeated.length > 1) {
          issue(
            'A',
            'DUPLICATE_INTERNAL_CODE',
            `El código interno «${row.internalCode}» se repite en ` +
              `${listRows(repeated.filter((n) => n !== row.rowNumber))}. El sistema no distingue ` +
              'mayúsculas, espacios, guiones, puntos ni barras: A-1 y A1 son el mismo código.',
          );
        }
      }
      if (row.name === null && !blocked.has('D')) issue('D', 'MISSING_NAME', 'Falta el nombre.');
      if (row.location === null && !blocked.has('H')) {
        issue(
          'H',
          'LOCATION_REQUIRED',
          'Falta la ubicación: todo producto con stock necesita una.',
        );
      }
      if (!blocked.has('I')) quantity = validateQuantity(row.quantity, (c, m) => issue('I', c, m));
      if (!blocked.has('J')) unitCost = validateCost(row.unitCostRaw, (c, m) => issue('J', c, m));
      if (!blocked.has('K')) {
        if (row.currency?.toUpperCase() === 'BOB') currency = 'BOB';
        else issue('K', 'INVALID_CURRENCY', 'La moneda debe ser BOB.');
      }
    }

    return {
      rowNumber: row.rowNumber,
      internalCode: row.internalCode,
      oem: row.oem,
      supplierCode: row.supplierCode,
      name: row.name,
      brand: row.brand,
      category: row.category,
      vehicles: row.vehicles,
      location: row.location,
      quantity,
      unitCost,
      currency,
      notes: row.notes,
      valid: issues.length === before,
    };
  });

  const compatibility = validateCompatibility(file, normalized, isExample, add);
  return { products, compatibility, issues: sortIssues(issues) };
}

type Report = (code: ImportIssueCode, message: string) => void;

const ASK_FOR_POINT =
  'Use punto decimal y sin separador de miles: escriba 1234.56, no 1.234,56 ni 1,234.56.';

const hasDecimalComma = (raw: string): boolean => raw.includes(',') && DECIMAL_COMMA.test(raw);

function validateQuantity(raw: string | null, report: Report): string | null {
  if (raw === null) {
    report('QUANTITY_REQUIRED', 'Falta la cantidad (puede ser 0).');
    return null;
  }
  if (THOUSANDS_POINT.test(raw)) {
    report(
      'QUANTITY_THOUSANDS_SEPARATOR',
      `La cantidad «${raw}» puede leerse como miles o como decimal. Escríbala sin separador: ${raw.replace('.', '')}.`,
    );
    return null;
  }
  const info = parseDecimal(raw);
  if (!info) {
    if (hasDecimalComma(raw))
      report('DECIMAL_COMMA', `La cantidad «${raw}» tiene coma. ${ASK_FOR_POINT}`);
    else report('QUANTITY_NOT_A_NUMBER', `La cantidad «${raw}» no es un número.`);
    return null;
  }
  if (info.sign < 0) {
    report('QUANTITY_NEGATIVE', 'La cantidad no puede ser negativa.');
    return null;
  }
  if (!info.isInteger) {
    report('QUANTITY_NOT_INTEGER', `La cantidad «${raw}» debe ser un número entero.`);
    return null;
  }
  if (info.integerDigits > QUANTITY_MAX_INTEGER_DIGITS) {
    report('QUANTITY_OUT_OF_RANGE', `La cantidad «${raw}» es demasiado grande.`);
    return null;
  }
  return info.integerText;
}

function validateCost(raw: string | null, report: Report): string | null {
  if (raw === null) {
    report('COST_REQUIRED', 'Falta el costo unitario de compra.');
    return null;
  }
  const info = parseDecimal(raw);
  if (!info) {
    if (hasDecimalComma(raw))
      report('DECIMAL_COMMA', `El costo «${raw}» tiene coma. ${ASK_FOR_POINT}`);
    else report('COST_NOT_A_NUMBER', `El costo «${raw}» no es un número.`);
    return null;
  }
  const rounded =
    info.integerDigits > COST_MAX_INTEGER_DIGITS
      ? null
      : roundDecimalHalfEven(raw, IMPORTED_COST_DECIMALS);
  if (rounded === null) {
    report('COST_OUT_OF_RANGE', `El costo «${raw}» es demasiado grande.`);
    return null;
  }
  if (info.sign <= 0 || ZERO.test(rounded)) {
    report(
      'COST_NOT_POSITIVE',
      `El costo debe ser mayor que cero con ${IMPORTED_COST_DECIMALS} decimales; «${raw}» no lo es.`,
    );
    return null;
  }
  return rounded;
}

function validateCompatibility(
  file: ParsedImportFile,
  products: readonly NormalizedProductRow[],
  isExample: (code: string | null) => boolean,
  add: (
    sheet: ImportSheet,
    rowNumber: number,
    column: string,
    code: ImportIssueCode,
    message: string,
  ) => void,
): ValidatedCompatibilityRow[] {
  if (!file.compatibility) return [];

  // Cada código de Productos (interno, OEM o proveedor), normalizado, con las filas que lo usan.
  const byCode = new Map<string, Set<number>>();
  for (const row of products) {
    if (isExample(row.internalCode)) continue;
    for (const code of [row.internalCode, row.oem, row.supplierCode]) {
      if (code === null) continue;
      const key = normalizeCode(code);
      if (key === '') continue;
      const rows = byCode.get(key) ?? new Set<number>();
      rows.add(row.rowNumber);
      byCode.set(key, rows);
    }
  }

  return file.compatibility.map((row): ValidatedCompatibilityRow => {
    const cell = row.cells[0];
    const text = cell ? cleanText(cell.text) : '';
    const productCode = text === '' ? null : text;
    const report = (code: ImportIssueCode, message: string) =>
      add(COMPATIBILITY_SHEET, row.rowNumber, 'A', code, message);
    const result = (productRowNumber: number | null, valid: boolean) => ({
      rowNumber: row.rowNumber,
      productCode,
      productRowNumber,
      valid,
    });

    if (productCode === null) {
      report('COMPAT_MISSING_CODE', 'Falta el código del producto.');
      return result(null, false);
    }
    if (isExample(productCode)) {
      report(
        'EXAMPLE_ROW',
        'Es una fila de ejemplo de la plantilla: bórrela antes de subir el archivo.',
      );
      return result(null, false);
    }
    const matches = [...(byCode.get(normalizeCode(productCode)) ?? [])].sort((a, b) => a - b);
    if (matches.length === 0) {
      report('COMPAT_CODE_NOT_FOUND', `El código «${productCode}» no está en la hoja Productos.`);
      return result(null, false);
    }
    if (matches.length > 1) {
      report(
        'COMPAT_CODE_AMBIGUOUS',
        `El código «${productCode}» corresponde a más de un producto (${listRows(matches)} de ` +
          'Productos). Use el código interno del producto.',
      );
      return result(null, false);
    }
    return result(matches[0]!, true);
  });
}
