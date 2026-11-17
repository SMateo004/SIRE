import { COMPATIBILITY_SHEET, PRODUCTS_SHEET } from './columns.js';

// IMP-11: reporte en memoria. Cada incidencia trae hoja, fila, columna, severidad, código estable y
// mensaje en español. Los códigos no se renombran: el test los fija.

export const IMPORT_ISSUE_CODES = [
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
] as const;

export type ImportIssueCode = (typeof IMPORT_ISSUE_CODES)[number];
export type ImportSheet = typeof PRODUCTS_SHEET | typeof COMPATIBILITY_SHEET;

export interface ImportIssue {
  readonly sheet: ImportSheet;
  readonly rowNumber: number;
  /** Letra de la columna de Excel. */
  readonly column: string;
  readonly severity: 'error' | 'warning';
  readonly code: ImportIssueCode;
  readonly message: string;
}

const SHEET_ORDER: Record<ImportSheet, number> = { Productos: 0, Compatibilidad: 1 };

const columnOrder = (letters: string): number =>
  [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);

/** Por hoja, fila y columna; dentro de la misma celda, en el orden en que se detectaron. */
export function sortIssues(issues: readonly ImportIssue[]): ImportIssue[] {
  return issues
    .map((issue, index) => ({ issue, index }))
    .sort(
      (a, b) =>
        SHEET_ORDER[a.issue.sheet] - SHEET_ORDER[b.issue.sheet] ||
        a.issue.rowNumber - b.issue.rowNumber ||
        columnOrder(a.issue.column) - columnOrder(b.issue.column) ||
        a.index - b.index,
    )
    .map(({ issue }) => issue);
}
