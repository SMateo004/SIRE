// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { SaleRuleError, type SaleRuleCode } from './internal/domain/index.js';
export { SalesModule } from './internal/sales.module.js';
export {
  BELOW_MARGIN_SETTING,
  DEFAULT_SALE_SETTINGS,
  taxesAt,
} from './internal/postgres/postgres-ports.js';
export {
  type MarginPreview,
  MarginPreviewService,
  type PriceQuote,
} from './internal/margin-preview.service.js';
