// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { CatalogModule } from './internal/catalog.module.js';
export { type ProductRecord, ProductsService } from './internal/products.service.js';
