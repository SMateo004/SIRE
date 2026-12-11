import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  jsonb,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { category, product } from './catalog.js';
import { createdAt, id, updatedAt } from './columns.js';
import { appUser, workstation } from './identity.js';
import { location } from './inventory.js';
import { branch, organization } from './tenancy.js';

// Ventas, devoluciones, cotizaciones y política de margen (HITO 6). Nombres conceptuales en
// docs/equivalencias-tablas.md (ADR-014).
//
// Dinero en numeric(18,4) [SUPUESTO, pedido del responsable 2026-11-17: 4 decimales]; ADR-004
// pedía numeric(14,2) para importes y (18,6) para costos. Cantidades en numeric(14,3) (ADR-004),
// aunque el dominio solo acepta enteros hasta que se responda D-14.
const amount = () => numeric({ precision: 18, scale: 4 });
const rate = () => numeric({ precision: 7, scale: 4 });
const qty = () => numeric({ precision: 14, scale: 3 });

export const marginLevel = pgEnum('margin_level', ['PRODUCT', 'CATEGORY', 'GLOBAL']);
export const saleStatus = pgEnum('sale_status', ['COMPLETED', 'VOIDED']);
export const paymentMethod = pgEnum('payment_method', ['CASH', 'QR', 'TRANSFER', 'CARD']);
export const quoteStatus = pgEnum('quote_status', ['OPEN', 'CONVERTED']);
// SESSION en el piloto mínimo; la etapa 2 agrega PIN como valor nuevo (reglas de crecimiento).
export const saleAuthorizationMethod = pgEnum('sale_authorization_method', ['SESSION']);

// Conceptual: politica_margen (ADR-017). Gana el producto, después la categoría, después el global.
export const marginPolicy = pgTable(
  'margin_policy',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    level: marginLevel().notNull(),
    productId: uuid().references(() => product.id),
    categoryId: uuid().references(() => category.id),
    minMargin: rate().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'margin_policy_ref_ck',
      sql`(${t.level} = 'PRODUCT' AND ${t.productId} IS NOT NULL AND ${t.categoryId} IS NULL)
        OR (${t.level} = 'CATEGORY' AND ${t.categoryId} IS NOT NULL AND ${t.productId} IS NULL)
        OR (${t.level} = 'GLOBAL' AND ${t.productId} IS NULL AND ${t.categoryId} IS NULL)`,
    ),
    check('margin_policy_range_ck', sql`${t.minMargin} >= 0 AND ${t.minMargin} < 1`),
    uniqueIndex('margin_policy_global_uq')
      .on(t.organizationId)
      .where(sql`${t.level} = 'GLOBAL'`),
    uniqueIndex('margin_policy_product_uq')
      .on(t.organizationId, t.productId)
      .where(sql`${t.level} = 'PRODUCT'`),
    uniqueIndex('margin_policy_category_uq')
      .on(t.organizationId, t.categoryId)
      .where(sql`${t.level} = 'CATEGORY'`),
  ],
);

// Conceptual: cotizacion. No reserva stock (decisión 5).
export const quote = pgTable(
  'quote',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    // Correlativo por tienda: lo pone el trigger de document_counter, no la aplicación.
    number: bigint({ mode: 'number' }).notNull().default(0),
    status: quoteStatus().notNull().default('OPEN'),
    sellerUserId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
    validUntil: timestamp({ withTimezone: true }).notNull(),
    currency: text().notNull().default('BOB'),
    ivaRate: rate().notNull(),
    itRate: rate().notNull(),
    gross: amount().notNull(),
    discount: amount().notNull(),
    total: amount().notNull(),
    iva: amount().notNull(),
    it: amount().notNull(),
    // La FK a sale va en la migración, a mano: las dos tablas se referencian entre sí.
    saleId: uuid(),
  },
  (t) => [
    uniqueIndex('quote_number_uq').on(t.organizationId, t.number),
    index('quote_org_branch_number_idx').on(t.organizationId, t.branchId, t.number),
    check('quote_currency_ck', sql`${t.currency} = 'BOB'`),
    check('quote_status_ck', sql`(${t.status} = 'CONVERTED') = (${t.saleId} IS NOT NULL)`),
  ],
);

export const quoteItem = pgTable(
  'quote_item',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    quoteId: uuid()
      .notNull()
      .references(() => quote.id),
    lineNo: integer().notNull(),
    productId: uuid()
      .notNull()
      .references(() => product.id),
    skuSnapshot: text().notNull(),
    nameSnapshot: text().notNull(),
    quantity: qty().notNull(),
    unitPrice: amount().notNull(),
    gross: amount().notNull(),
    discount: amount().notNull(),
    net: amount().notNull(),
    iva: amount().notNull(),
    it: amount().notNull(),
  },
  (t) => [
    uniqueIndex('quote_item_line_uq').on(t.quoteId, t.lineNo),
    check('quote_item_quantity_ck', sql`${t.quantity} > 0`),
  ],
);

// Conceptual: venta. Nunca se borra: se anula (CLAUDE.md §3).
export const sale = pgTable(
  'sale',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    // Correlativo por tienda: lo pone el trigger de document_counter, no la aplicación.
    number: bigint({ mode: 'number' }).notNull().default(0),
    status: saleStatus().notNull().default('COMPLETED'),
    // Reglas de crecimiento (docs/decisiones-piloto.md): vendedor, usuario de la sesión y estación
    // por separado. En el piloto mínimo, sin PIN, vendedor y sesión coinciden y la estación es nula.
    sellerUserId: uuid()
      .notNull()
      .references(() => appUser.id),
    sessionUserId: uuid()
      .notNull()
      .references(() => appUser.id),
    workstationId: uuid().references(() => workstation.id),
    // CRM (etapa 2): nulo en todo el piloto; la FK a customer se agrega cuando exista la tabla.
    customerId: uuid(),
    createdAt: createdAt(),
    physicalInvoiceNumber: text(),
    quoteId: uuid().references(() => quote.id),
    currency: text().notNull().default('BOB'),
    gross: amount().notNull(),
    discount: amount().notNull(),
    total: amount().notNull(),
    iva: amount().notNull(),
    it: amount().notNull(),
    belowMinimum: boolean().notNull(),
    // Autorización bajo margen: quién, con qué método y por qué (decisión 22).
    authorizationMethod: saleAuthorizationMethod(),
    authorizationReason: text(),
    authorizedByUserId: uuid().references(() => appUser.id),
    voidReason: text(),
    voidedByUserId: uuid().references(() => appUser.id),
    voidedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('sale_number_uq').on(t.organizationId, t.number),
    index('sale_org_branch_created_idx').on(t.organizationId, t.branchId, t.createdAt),
    check('sale_currency_ck', sql`${t.currency} = 'BOB'`),
    check(
      'sale_invoice_ck',
      sql`${t.physicalInvoiceNumber} IS NULL OR length(${t.physicalInvoiceNumber}) BETWEEN 1 AND 30`,
    ),
    check(
      'sale_authorization_ck',
      sql`(${t.authorizationReason} IS NULL) = (${t.authorizedByUserId} IS NULL)
        AND (${t.authorizationReason} IS NULL) = (${t.authorizationMethod} IS NULL)`,
    ),
    check(
      'sale_void_ck',
      sql`(${t.status} = 'VOIDED') = (${t.voidedAt} IS NOT NULL)
        AND (${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)
        AND (${t.voidedAt} IS NULL) = (${t.voidedByUserId} IS NULL)`,
    ),
  ],
);

// Conceptual: pago de venta. Un registro por pago, con método, moneda e importe: el cierre de caja
// los lee sin cambiar la venta (reglas de crecimiento). El piloto registra un solo pago por venta.
export const salePayment = pgTable(
  'sale_payment',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    saleId: uuid()
      .notNull()
      .references(() => sale.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    method: paymentMethod().notNull(),
    currency: text().notNull().default('BOB'),
    amount: amount().notNull(),
    // Vuelto entregado; solo en efectivo.
    change: amount().notNull().default('0'),
    createdAt: createdAt(),
  },
  (t) => [
    index('sale_payment_sale_idx').on(t.saleId),
    index('sale_payment_branch_created_idx').on(t.organizationId, t.branchId, t.createdAt),
    check('sale_payment_currency_ck', sql`${t.currency} = 'BOB'`),
    check('sale_payment_amount_ck', sql`${t.amount} > 0 AND ${t.change} >= 0`),
    check('sale_payment_change_ck', sql`${t.method} = 'CASH' OR ${t.change} = 0`),
  ],
);

// Conceptual: venta_item. Congela costo, tasas y margen (ADR-015 §4).
export const saleItem = pgTable(
  'sale_item',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    saleId: uuid()
      .notNull()
      .references(() => sale.id),
    lineNo: integer().notNull(),
    productId: uuid()
      .notNull()
      .references(() => product.id),
    skuSnapshot: text().notNull(),
    nameSnapshot: text().notNull(),
    // Ubicación de la que salió.
    locationId: uuid()
      .notNull()
      .references(() => location.id),
    quantity: qty().notNull(),
    unitPrice: amount().notNull(),
    gross: amount().notNull(),
    discount: amount().notNull(),
    net: amount().notNull(),
    unitCostSnapshot: amount().notNull(),
    cost: amount().notNull(),
    ivaRate: rate().notNull(),
    itRate: rate().notNull(),
    iva: amount().notNull(),
    it: amount().notNull(),
    margin: numeric({ precision: 12, scale: 4 }).notNull(),
    minMargin: rate().notNull(),
    minMarginLevel: marginLevel().notNull(),
    belowMinimum: boolean().notNull(),
  },
  (t) => [
    uniqueIndex('sale_item_line_uq').on(t.saleId, t.lineNo),
    uniqueIndex('sale_item_product_uq').on(t.saleId, t.productId),
    check('sale_item_quantity_ck', sql`${t.quantity} > 0`),
    check('sale_item_net_ck', sql`${t.net} > 0 AND ${t.net} = ${t.gross} - ${t.discount}`),
  ],
);

// Conceptual: devolucion.
export const saleReturn = pgTable(
  'sale_return',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    saleId: uuid()
      .notNull()
      .references(() => sale.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    // Ubicación donde se repuso.
    locationId: uuid()
      .notNull()
      .references(() => location.id),
    reason: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
    refundTotal: amount().notNull(),
    // Cómo se reintegró el dinero (migración 0020). Las devoluciones anteriores quedaron en CASH,
    // que era el supuesto del cierre de caja (MW-13).
    refundMethod: paymentMethod().notNull(),
  },
  (t) => [
    index('sale_return_sale_idx').on(t.saleId),
    check('sale_return_reason_ck', sql`length(trim(${t.reason})) > 0`),
  ],
);

export const saleReturnItem = pgTable(
  'sale_return_item',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    saleReturnId: uuid()
      .notNull()
      .references(() => saleReturn.id),
    saleItemId: uuid()
      .notNull()
      .references(() => saleItem.id),
    productId: uuid()
      .notNull()
      .references(() => product.id),
    quantity: qty().notNull(),
    refund: amount().notNull(),
  },
  (t) => [
    index('sale_return_item_sale_item_idx').on(t.saleItemId),
    check('sale_return_item_quantity_ck', sql`${t.quantity} > 0`),
  ],
);

// Conceptual: cierre_caja (MW-14). Inmutable: corregir un cierre es otro cierre que apunta al que
// reemplaza (supersedes_id). Por sucursal y día hay un solo cierre original, y cada cierre se
// reemplaza a lo sumo una vez, así que el vigente es el único que nadie reemplazó.
export const cashClose = pgTable(
  'cash_close',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    // Día de Bolivia que se cierra (America/La_Paz).
    businessDate: date({ mode: 'string' }).notNull(),
    expectedCash: amount().notNull(),
    countedCash: amount().notNull(),
    difference: amount().notNull(),
    reason: text(),
    // La caja por forma de pago tal como la vio el cierre.
    summary: jsonb().notNull().default({}),
    closedByUserId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
    // La FK a sí misma va en la migración, a mano.
    supersedesId: uuid(),
  },
  (t) => [
    uniqueIndex('cash_close_original_uq')
      .on(t.organizationId, t.branchId, t.businessDate)
      .where(sql`${t.supersedesId} IS NULL`),
    uniqueIndex('cash_close_supersedes_uq').on(t.supersedesId),
    index('cash_close_branch_date_idx').on(t.organizationId, t.branchId, t.businessDate),
    check('cash_close_counted_ck', sql`${t.countedCash} >= 0`),
    check('cash_close_difference_ck', sql`${t.difference} = ${t.countedCash} - ${t.expectedCash}`),
    // Con diferencia o al corregir, el motivo es obligatorio.
    check(
      'cash_close_reason_ck',
      sql`(${t.reason} IS NOT NULL AND length(btrim(${t.reason})) > 0)
        OR (${t.difference} = 0 AND ${t.supersedesId} IS NULL AND ${t.reason} IS NULL)`,
    ),
  ],
);
