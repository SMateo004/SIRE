// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { PricingModule } from './internal/pricing.module.js';
export { type PriceRecord, PricingService } from './internal/pricing.service.js';
