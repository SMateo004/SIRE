// Dominio de ventas: funciones puras, sin base de datos ni NestJS.
export { money, toMoneyText } from '@sisrep/shared';
export { SaleRuleError, type SaleRuleCode } from './errors.js';
export { lineMargin, priceForMargin, resolveMinMargin, taxesOf } from './margin.js';
export {
  escapeHtml,
  formatBob,
  formatRate,
  type PrintableQuote,
  renderQuoteHtml,
} from './print.js';
export {
  priceQuote,
  type PricedQuote,
  QUOTE_VALIDITY_DAYS,
  type QuoteLine,
  quoteToSaleLines,
  type StoredQuote,
} from './quote.js';
export {
  MAX_QUANTITY,
  PAYMENT_METHODS,
  type PaymentMethod,
  type PricedSale,
  type PricedSaleLine,
  priceSale,
  type SaleLineInput,
  settlePayment,
} from './sale.js';
export type {
  MarginLevel,
  MarginPolicy,
  MovementType,
  SaleActorCapabilities,
  SaleProduct,
  SaleSettings,
  StockLine,
  StockMovementRequest,
  TaxRates,
} from './types.js';
export {
  type PlannedReturn,
  planReturn,
  planVoid,
  requireReason,
  type ReturnRequest,
  type SaleForReversal,
  type SoldItem,
} from './void-return.js';
