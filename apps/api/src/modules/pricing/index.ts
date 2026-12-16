// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { PricingModule } from './internal/pricing.module.js';
export {
  type PriceAssessmentAudit,
  type PriceRecord,
  PricingService,
  type SetPriceInput,
} from './internal/pricing.service.js';
export { priceText } from './internal/schemas.js';
