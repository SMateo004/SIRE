import { roundDecimalHalfUp } from '@sisrep/shared';
import { cleanText, columnLetter, PRODUCT_COLUMNS } from './columns.js';
import type { SheetRow } from './sheet.js';

// IMP-06: una fila de Productos con sus celdas normalizadas. No valida reglas de negocio (eso es el
// bloque C): solo deja el texto limpio y el costo con 4 decimales, mitad hacia arriba (Q-5 y C-6).

type ProductKey = (typeof PRODUCT_COLUMNS)[number]['key'];

export type CellIssueCode = 'FORMULA_WITHOUT_VALUE' | 'CELL_ERROR';

export interface CellIssue {
  readonly column: string;
  readonly code: CellIssueCode;
}

export type NormalizedProductRow = { readonly rowNumber: number } & {
  readonly [K in Exclude<ProductKey, 'unitCost'>]: string | null;
} & {
  /** Costo con 4 decimales, o `null` si la celda no tiene un número. */
  readonly unitCost: string | null;
  /** Texto original del costo, para el reporte. */
  readonly unitCostRaw: string | null;
  readonly cellIssues: readonly CellIssue[];
};

/** Decimales con que se guarda el costo unitario importado (Q-5). En pantalla se muestran 2. */
export const IMPORTED_COST_DECIMALS = 4;

export function normalizeProductRow(row: SheetRow): NormalizedProductRow {
  const values = {} as Record<ProductKey, string | null>;
  const cellIssues: CellIssue[] = [];
  PRODUCT_COLUMNS.forEach((column, i) => {
    const cell = row.cells[i];
    if (cell?.kind === 'formula-without-value' || cell?.kind === 'error') {
      cellIssues.push({
        column: columnLetter(i),
        code: cell.kind === 'error' ? 'CELL_ERROR' : 'FORMULA_WITHOUT_VALUE',
      });
      values[column.key] = null;
      return;
    }
    const text = cell ? cleanText(cell.text) : '';
    values[column.key] = text === '' ? null : text;
  });
  const unitCostRaw = values.unitCost;
  const unitCost =
    unitCostRaw === null ? null : roundDecimalHalfUp(unitCostRaw, IMPORTED_COST_DECIMALS);
  return { rowNumber: row.rowNumber, ...values, unitCost, unitCostRaw, cellIssues };
}
