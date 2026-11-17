import { posix } from 'node:path';
import {
  COMPATIBILITY_COLUMNS,
  COMPATIBILITY_SHEET,
  PRODUCT_COLUMNS,
  PRODUCTS_SHEET,
  type ImportLimits,
} from './columns.js';
import { ImportFileError } from './import-file-error.js';
import { SheetCollector, type CellKind, type RawCell, type SheetRow } from './sheet.js';
import { parseXmlEntry } from './xml.js';
import { DecompressionBudget, readCentralDirectory, type ZipEntryInfo } from './zip.js';

// Lector de SpreadsheetML con solo lo que usa la plantilla (ADR-037, reglas 4 a 7): se leen
// [Content_Types].xml, workbook.xml y sus relaciones, sharedStrings.xml y las hojas Productos y
// Compatibilidad. Las fórmulas no se evalúan: se usa el valor que guardó Excel.

export interface XlsxContent {
  readonly products: SheetRow[];
  readonly compatibility: SheetRow[] | null;
  readonly decompressedBytes: number;
}

const MAX_EXCEL_ROW = 1_048_576;
const CELL_REF = /^([A-Z]{1,3})(\d+)$/;

const notAWorkbook = () =>
  new ImportFileError(
    'UNKNOWN_FORMAT',
    'El archivo no es un libro de Excel. Suba la plantilla .xlsx o un CSV guardado como «CSV UTF-8».',
  );

export function readXlsx(bytes: Uint8Array, limits: ImportLimits): XlsxContent {
  const entries = readCentralDirectory(bytes);
  rejectMacros(entries);
  const budget = new DecompressionBudget(limits.maxDecompressedBytes);
  const entry = (name: string): ZipEntryInfo | undefined => entries.get(name);

  const contentTypes = entry('[Content_Types].xml');
  const workbook = entry('xl/workbook.xml');
  if (!contentTypes || !workbook) throw notAWorkbook();

  parseXmlEntry(bytes, contentTypes, budget, {
    open(name, attributes) {
      if (/macroEnabled/i.test(attributes.ContentType ?? '')) throw macros();
    },
  });

  const sheets = new Map<string, string>();
  parseXmlEntry(bytes, workbook, budget, {
    open(name, attributes) {
      if (name !== 'sheet') return;
      const relationId = Object.entries(attributes).find(([key]) => key.endsWith(':id'))?.[1];
      if (attributes.name && relationId)
        sheets.set(attributes.name.trim().toLowerCase(), relationId);
    },
  });

  const targets = new Map<string, string>();
  let sharedStringsPath = 'xl/sharedStrings.xml';
  const rels = entry('xl/_rels/workbook.xml.rels');
  if (rels) {
    parseXmlEntry(bytes, rels, budget, {
      open(name, attributes) {
        if (name !== 'Relationship' || !attributes.Id || !attributes.Target) return;
        const path = resolvePart(attributes.Target);
        targets.set(attributes.Id, path);
        if (attributes.Type?.endsWith('/sharedStrings')) sharedStringsPath = path;
      },
    });
  }
  const sheetEntry = (sheetName: string): ZipEntryInfo | undefined => {
    const relationId = sheets.get(sheetName.toLowerCase());
    const path = relationId ? targets.get(relationId) : undefined;
    const found = path ? entry(path) : undefined;
    if (relationId && !found) throw notAWorkbook();
    return found;
  };

  const productsEntry = sheetEntry(PRODUCTS_SHEET);
  if (!productsEntry) {
    throw new ImportFileError(
      'MISSING_SHEET',
      `El archivo no tiene la hoja «${PRODUCTS_SHEET}». Use la plantilla sin renombrar sus hojas.`,
    );
  }
  const compatibilityEntry = sheetEntry(COMPATIBILITY_SHEET);

  const sharedStringsEntry = entry(sharedStringsPath);
  // Un texto compartido se lee una vez pero cada celda que lo usa lo repite: lo que cuenta para la
  // memoria es el texto ya resuelto de todas las celdas, no solo lo descomprimido.
  const cellText = new CellTextBudget(limits.maxDecompressedBytes);
  const sharedStrings = sharedStringsEntry
    ? readSharedStrings(bytes, sharedStringsEntry, budget, limits)
    : [];

  const products = readSheet(
    bytes,
    productsEntry,
    budget,
    new SheetCollector(
      PRODUCTS_SHEET,
      PRODUCT_COLUMNS.map((c) => c.header),
      limits,
    ),
    sharedStrings,
    cellText,
    limits,
  );
  const compatibility = compatibilityEntry
    ? readSheet(
        bytes,
        compatibilityEntry,
        budget,
        new SheetCollector(
          COMPATIBILITY_SHEET,
          COMPATIBILITY_COLUMNS.map((c) => c.header),
          limits,
        ),
        sharedStrings,
        cellText,
        limits,
      )
    : null;
  return { products, compatibility, decompressedBytes: budget.bytes };
}

/** Caracteres de todas las celdas leídas, con los textos compartidos ya resueltos. */
class CellTextBudget {
  private used = 0;

  constructor(private readonly limit: number) {}

  add(chars: number): void {
    this.used += chars;
    if (this.used > this.limit) {
      throw new ImportFileError(
        'DECOMPRESSED_TOO_LARGE',
        `El texto de las celdas suma más de ${Math.round(this.limit / 1_000_000)} millones de ` +
          'caracteres. Divida el archivo en partes más chicas.',
      );
    }
  }
}

const macros = () =>
  new ImportFileError(
    'MACROS_NOT_ALLOWED',
    'El archivo tiene macros. Guárdelo como «Libro de Excel (.xlsx)», sin macros.',
  );

function rejectMacros(entries: ReadonlyMap<string, ZipEntryInfo>): void {
  for (const name of entries.keys()) {
    if (/vbaproject|vbadata/i.test(name)) throw macros();
  }
}

/** Ruta de una parte relativa a xl/ (o absoluta desde la raíz del paquete). */
function resolvePart(target: string): string {
  const path = target.startsWith('/')
    ? posix.normalize(target.slice(1))
    : posix.normalize(posix.join('xl', target));
  return path;
}

function tooLong(where: string, limits: ImportLimits): ImportFileError {
  return new ImportFileError(
    'CELL_TOO_LONG',
    `${where} tiene más de ${limits.maxCellChars.toLocaleString('es-BO')} caracteres, el máximo ` +
      'de una celda de Excel.',
  );
}

function readSharedStrings(
  bytes: Uint8Array,
  entry: ZipEntryInfo,
  budget: DecompressionBudget,
  limits: ImportLimits,
): string[] {
  const strings: string[] = [];
  let current: string[] | null = null;
  let length = 0;
  let inText = false;
  let phonetic = 0;
  parseXmlEntry(bytes, entry, budget, {
    open(name) {
      if (name === 'si') {
        current = [];
        length = 0;
      } else if (name === 'rPh') phonetic++;
      else if (name === 't' && current && phonetic === 0) inText = true;
    },
    close(name) {
      if (name === 'si' && current) {
        strings.push(current.join(''));
        current = null;
      } else if (name === 'rPh') phonetic--;
      else if (name === 't') inText = false;
    },
    text(text) {
      if (!inText || !current) return;
      length += text.length;
      if (length > limits.maxCellChars) throw tooLong('Un texto del archivo', limits);
      current.push(text);
    },
  });
  return strings;
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function readSheet(
  bytes: Uint8Array,
  entry: ZipEntryInfo,
  budget: DecompressionBudget,
  collector: SheetCollector,
  sharedStrings: readonly string[],
  cellText: CellTextBudget,
  limits: ImportLimits,
): SheetRow[] {
  let rowNumber = 0;
  let cells = new Map<number, RawCell>();
  let column = -1;
  // Celda en curso.
  let type = '';
  let ref = '';
  let hasFormula = false;
  let hasValue = false;
  let collecting: 'v' | 't' | null = null;
  let inInline = false;
  let phonetic = 0;
  let parts: string[] = [];
  let length = 0;

  const fail = (detail: string) =>
    new ImportFileError('INVALID_XLSX', `El archivo .xlsx no es válido: ${detail}.`);

  parseXmlEntry(bytes, entry, budget, {
    open(name, attributes) {
      switch (name) {
        case 'row': {
          const declared = attributes.r ? Number(attributes.r) : rowNumber + 1;
          if (!Number.isInteger(declared) || declared <= rowNumber || declared > MAX_EXCEL_ROW) {
            throw fail(`fila ${attributes.r ?? '?'} fuera de orden`);
          }
          rowNumber = declared;
          cells = new Map();
          column = -1;
          break;
        }
        case 'c': {
          ref = attributes.r ?? '';
          const match = CELL_REF.exec(ref);
          column = match ? columnIndex(match[1]!) : column + 1;
          if (match && Number(match[2]) !== rowNumber)
            throw fail(`la celda ${ref} está en otra fila`);
          type = attributes.t ?? 'n';
          hasFormula = false;
          hasValue = false;
          inInline = false;
          parts = [];
          length = 0;
          break;
        }
        case 'f':
          hasFormula = true;
          break;
        case 'v':
          hasValue = true;
          collecting = 'v';
          break;
        case 'is':
          inInline = true;
          hasValue = true;
          break;
        case 'rPh':
          phonetic++;
          break;
        case 't':
          if (inInline && phonetic === 0) collecting = 't';
          break;
      }
    },
    close(name) {
      if (name === 'v' || name === 't') collecting = null;
      else if (name === 'rPh') phonetic--;
      else if (name === 'is') inInline = false;
      else if (name === 'c') {
        const cell = toCell(parts.join(''));
        if (cell) cells.set(column, cell);
      } else if (name === 'row') collector.addRow(rowNumber, cells);
    },
    text(text) {
      if (!collecting) return;
      length += text.length;
      if (length > limits.maxCellChars) throw tooLong(`La celda ${ref || 'sin nombre'}`, limits);
      parts.push(text);
    },
  });
  return collector.finish();

  function toCell(value: string): RawCell | null {
    if (!hasValue) return hasFormula ? { kind: 'formula-without-value', text: '' } : null;
    let kind: CellKind = 'text';
    let text = value;
    switch (type) {
      case 's': {
        const index = Number(value);
        const shared = Number.isInteger(index) ? sharedStrings[index] : undefined;
        if (shared === undefined) throw fail(`la celda ${ref} apunta a un texto que no existe`);
        text = shared;
        break;
      }
      case 'n':
        kind = 'number';
        break;
      case 'b':
        kind = 'boolean';
        break;
      case 'e':
        kind = 'error';
        break;
      // 'str' (resultado de fórmula), 'inlineStr' y 'd' (fecha ISO) quedan como texto.
    }
    cellText.add(text.length);
    return { kind, text };
  }
}
