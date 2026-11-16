import { parse } from 'csv-parse/sync';
import { PRODUCT_COLUMNS, PRODUCTS_SHEET, type ImportLimits } from './columns.js';
import { ImportFileError } from './import-file-error.js';
import { SheetCollector, type RawCell, type SheetRow } from './sheet.js';

// CSV con las columnas de la hoja Productos (ADR-037, csv-parse). Va en UTF-8, con punto decimal, y
// separado por coma o por punto y coma: se usa el separador que deja el encabezado en 12 columnas
// [SUPUESTO: Excel en español guarda el CSV con punto y coma].

export function readCsv(text: string, limits: ImportLimits): SheetRow[] {
  const delimiter = countOutsideQuotes(text, ';') > countOutsideQuotes(text, ',') ? ';' : ',';
  const collector = new SheetCollector(
    PRODUCTS_SHEET,
    PRODUCT_COLUMNS.map((c) => c.header),
    limits,
  );

  try {
    parse(text, {
      delimiter,
      bom: true,
      relax_column_count: true,
      skip_empty_lines: false,
      max_record_size: limits.maxCellChars * PRODUCT_COLUMNS.length,
      // Cada registro se entrega al colector y no se guarda: devolver null lo descarta.
      on_record: (record: string[], context) => {
        const cells = new Map<number, RawCell>();
        record.forEach((value, i) => {
          if (value.length > limits.maxCellChars) {
            throw new ImportFileError(
              'CELL_TOO_LONG',
              `La fila ${context.records} tiene una celda de más de ` +
                `${limits.maxCellChars.toLocaleString('es-BO')} caracteres.`,
            );
          }
          if (value !== '') cells.set(i, { kind: 'text', text: value });
        });
        collector.addRow(context.records, cells);
        return null;
      },
    });
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
    throw new ImportFileError(
      'INVALID_CSV',
      `El CSV no es válido: ${error instanceof Error ? error.message : String(error)}.`,
    );
  }
  return collector.finish();
}

/** Cuenta `char` en el primer registro (el encabezado), sin contar lo que va entre comillas. */
function countOutsideQuotes(text: string, char: string): number {
  let n = 0;
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c === char) n++;
  }
  return n;
}
