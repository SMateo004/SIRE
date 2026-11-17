import { cleanText, columnLetter, type ImportLimits } from './columns.js';
import { ImportFileError } from './import-file-error.js';

// Filas crudas de una hoja, tal como vienen del archivo, después de validar el encabezado (IMP-05).
// Las filas vacías no se guardan y el número de fila es el de Excel.

export type CellKind = 'text' | 'number' | 'boolean' | 'error' | 'formula-without-value';

export interface RawCell {
  readonly kind: CellKind;
  readonly text: string;
}

export interface SheetRow {
  readonly rowNumber: number;
  /** Una posición por columna esperada; `null` si la celda no existe. */
  readonly cells: readonly (RawCell | null)[];
}

const isBlank = (cell: RawCell | null | undefined): boolean =>
  !cell || (cell.kind !== 'formula-without-value' && cleanText(cell.text) === '');

export class SheetCollector {
  private readonly rows: SheetRow[] = [];
  private headerSeen = false;

  constructor(
    private readonly sheetName: string,
    private readonly headers: readonly string[],
    private readonly limits: ImportLimits,
  ) {}

  /** `cells` trae todas las columnas leídas; las que pasan de las esperadas solo cuentan en el encabezado. */
  addRow(rowNumber: number, cells: ReadonlyMap<number, RawCell>): void {
    if (rowNumber === 1) {
      this.checkHeader(cells);
      return;
    }
    if (!this.headerSeen) this.checkHeader(new Map());
    const kept = this.headers.map((_, i) => cells.get(i) ?? null);
    if (kept.every(isBlank)) return;
    if (this.rows.length >= this.limits.maxRows) {
      throw new ImportFileError(
        'TOO_MANY_ROWS',
        `La hoja ${this.sheetName} tiene más de ${this.limits.maxRows.toLocaleString('es-BO')} ` +
          'filas con datos. Divida el archivo en partes más chicas.',
      );
    }
    this.rows.push({ rowNumber, cells: kept });
  }

  finish(): SheetRow[] {
    if (!this.headerSeen) this.checkHeader(new Map());
    return this.rows;
  }

  private checkHeader(cells: ReadonlyMap<number, RawCell>): void {
    this.headers.forEach((expected, i) => {
      const actual = cleanText(cells.get(i)?.text ?? '');
      if (actual !== cleanText(expected)) {
        const found = actual === '' ? 'está vacía' : `se llama «${actual}»`;
        throw new ImportFileError(
          'HEADER_MISMATCH',
          `En la hoja ${this.sheetName}, la columna ${columnLetter(i)} debe llamarse ` +
            `«${expected}» y ${found}. Use la plantilla sin cambiar ni mover columnas.`,
        );
      }
    });
    for (const [index, cell] of cells) {
      if (index >= this.headers.length && !isBlank(cell)) {
        throw new ImportFileError(
          'HEADER_MISMATCH',
          `La hoja ${this.sheetName} tiene una columna de más en ${columnLetter(index)} ` +
            `(«${cleanText(cell.text)}»). Use la plantilla sin agregar columnas.`,
        );
      }
    }
    this.headerSeen = true;
  }
}
