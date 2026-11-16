import { createHash } from 'node:crypto';
import { IMPORT_LIMITS, type ImportLimits } from './columns.js';
import { readCsv } from './csv-reader.js';
import { ImportFileError } from './import-file-error.js';
import type { SheetRow } from './sheet.js';
import { readXlsx } from './xlsx-reader.js';

// IMP-04: punto de entrada del lector. Reconoce el formato por el contenido, no por el nombre del
// archivo: zip (xlsx), contenedor OLE (xlsx con contraseña o .xls viejo) o texto UTF-8 (CSV).

export interface ParsedImportFile {
  readonly format: 'xlsx' | 'csv';
  /** SHA-256 del archivo subido, en hexadecimal: el mismo archivo no se aplica dos veces. */
  readonly sha256: string;
  readonly products: SheetRow[];
  /** Hoja Compatibilidad; `null` si el archivo no la trae (es opcional). */
  readonly compatibility: SheetRow[] | null;
  /** Bytes descomprimidos de las partes leídas del xlsx; en CSV, el tamaño del archivo. */
  readonly decompressedBytes: number;
}

const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
] as const;
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  signature.every((byte, i) => bytes[i] === byte);

const unknownFormat = () =>
  new ImportFileError(
    'UNKNOWN_FORMAT',
    'No se reconoce el formato del archivo. Suba la plantilla .xlsx o un CSV guardado como ' +
      '«CSV UTF-8».',
  );

export function readImportFile(
  bytes: Uint8Array,
  limits: ImportLimits = IMPORT_LIMITS,
): ParsedImportFile {
  if (bytes.length > limits.maxFileBytes) {
    throw new ImportFileError(
      'FILE_TOO_LARGE',
      `El archivo pesa más de ${Math.round(limits.maxFileBytes / (1024 * 1024))} MB. Divídalo en ` +
        'partes más chicas.',
    );
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  if (ZIP_SIGNATURES.some((signature) => startsWith(bytes, signature))) {
    const content = readXlsx(bytes, limits);
    return { format: 'xlsx', sha256, ...content };
  }
  if (startsWith(bytes, OLE_SIGNATURE)) {
    throw new ImportFileError(
      'PROTECTED_FILE',
      'El archivo está protegido con contraseña o es un .xls antiguo. Guárdelo como «Libro de ' +
        'Excel (.xlsx)» sin contraseña.',
    );
  }

  if (bytes.includes(0)) throw unknownFormat();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw unknownFormat();
  }
  return {
    format: 'csv',
    sha256,
    products: readCsv(text, limits),
    compatibility: null,
    decompressedBytes: bytes.length,
  };
}
