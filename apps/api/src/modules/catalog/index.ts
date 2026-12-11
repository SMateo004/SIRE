// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { CatalogModule } from './internal/catalog.module.js';
export { CatalogSettingsService } from './internal/catalog-settings.service.js';
export { type CostMarginWarning, PriceChangeService } from './internal/price-change.service.js';
export {
  type Actor as CatalogActor,
  BULK_INSERT_ROWS,
  type BulkProductInput,
  type ProductRecord,
  ProductsService,
  translate as translateCatalogError,
} from './internal/products.service.js';
