// Errores de archivo del importador (IMP-04 e IMP-05): el archivo entero se rechaza, con un código
// estable y un mensaje en español para el usuario. Los errores de fila llegan con el reporte (IMP-11).

export const IMPORT_FILE_ERROR_CODES = [
  'FILE_TOO_LARGE',
  'TOO_MANY_ROWS',
  'UNKNOWN_FORMAT',
  'MACROS_NOT_ALLOWED',
  'PROTECTED_FILE',
  'DECOMPRESSED_TOO_LARGE',
  'DOCTYPE_NOT_ALLOWED',
  'INVALID_XLSX',
  'INVALID_XML',
  'INVALID_CSV',
  'MISSING_SHEET',
  'HEADER_MISMATCH',
  'CELL_TOO_LONG',
] as const;

export type ImportFileErrorCode = (typeof IMPORT_FILE_ERROR_CODES)[number];

export class ImportFileError extends Error {
  constructor(
    readonly code: ImportFileErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImportFileError';
  }
}
