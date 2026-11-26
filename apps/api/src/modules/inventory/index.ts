// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { InventoryModule } from './inventory.module.js';
export { type MovementType } from './internal/movement-rules.js';
export {
  INITIAL_STOCK_ROWS,
  type InitialStockInput,
  insufficientStock,
  type MovementInput,
  normalizeLocation,
  type RecordedMovement,
  StockService,
} from './internal/stock.service.js';
