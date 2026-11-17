// API pública del módulo (ADR-001). Importador de Excel y CSV (docs/plan-importador.md): por ahora
// la lectura del archivo, la normalización y la validación sin base de datos, sin endpoints.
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
export { normalizeCode } from './internal/normalize-code.js';
export { readImportFile, type ParsedImportFile } from './internal/read-import-file.js';
export {
  IMPORT_ISSUE_CODES,
  type ImportIssue,
  type ImportIssueCode,
  type ImportSheet,
} from './internal/report.js';
export type { CellKind, RawCell, SheetRow } from './internal/sheet.js';
export {
  validateImportFile,
  type ImportReport,
  type ValidatedCompatibilityRow,
  type ValidatedProductRow,
} from './internal/validate.js';
