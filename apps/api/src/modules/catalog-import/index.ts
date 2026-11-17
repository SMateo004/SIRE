// API pública del módulo (ADR-001). Importador de Excel y CSV (docs/plan-importador.md): por ahora
// solo la lectura del archivo y la normalización, sin endpoints ni base de datos.
export {
  COMPATIBILITY_COLUMNS,
  IMPORT_LIMITS,
  PRODUCT_COLUMNS,
  type ImportLimits,
} from './internal/columns.js';
export {
  IMPORT_FILE_ERROR_CODES,
  ImportFileError,
  type ImportFileErrorCode,
} from './internal/import-file-error.js';
export {
  IMPORTED_COST_DECIMALS,
  normalizeProductRow,
  type CellIssue,
  type NormalizedProductRow,
} from './internal/normalize-row.js';
export { readImportFile, type ParsedImportFile } from './internal/read-import-file.js';
export type { CellKind, RawCell, SheetRow } from './internal/sheet.js';
