// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { SaleRuleError, type SaleRuleCode } from './internal/domain/index.js';
export { SalesModule } from './internal/sales.module.js';
