import { z } from 'zod';
import { REASON_MIN_LENGTH } from '@sisrep/shared';
import { MAX_QUANTITY, PAYMENT_METHODS } from './domain/index.js';

// Entrada: z.strictObject rechaza campos desconocidos (SEC-09). El dinero viaja como texto (ADR-004).
const uuid = z.uuid({ message: 'Identificador inválido' });
const moneyText = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'Importe con punto decimal y hasta 4 decimales, como texto');
const quantity = z.number().int('La cantidad es un número entero').min(1).max(MAX_QUANTITY);
const reason = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, `El motivo es obligatorio: ${REASON_MIN_LENGTH} letras o más`)
  .max(500);

const saleLine = z.strictObject({ productId: uuid, quantity, discount: moneyText.optional() });
const payment = z.strictObject({ method: z.enum(PAYMENT_METHODS), amount: moneyText });
const physicalInvoiceNumber = z.string().trim().max(30).nullable().optional();
// La autorización bajo el margen conserva su mínimo de 1: la regla de 3 letras (2026-12-03) es para
// anular, devolver, revertir, reubicar y ajustar.
const authorizationReason = z.string().trim().min(1, 'El motivo es obligatorio').max(500);
const belowMarginAuthorization = z.strictObject({ reason: authorizationReason }).optional();

export const idParams = z.strictObject({ id: uuid });

export const createSaleBody = z.strictObject({
  lines: z.array(saleLine).min(1).max(100),
  payment,
  physicalInvoiceNumber,
  belowMarginAuthorization,
});

export const saleByNumberQuery = z.strictObject({
  numero: z.coerce.number().int().min(1).max(2_147_483_647),
});

export const voidSaleBody = z.strictObject({ reason });

export const returnSaleBody = z.strictObject({
  items: z
    .array(z.strictObject({ saleItemId: uuid, quantity }))
    .min(1)
    .max(100),
  reason,
  branchId: uuid,
  // Obligatoria salvo con la regla sales.return_location = PRODUCT_ZONE (la API la pone).
  locationId: uuid.optional(),
  // Obligatorio desde la migración 0020: las devoluciones anteriores quedaron como efectivo.
  refundMethod: z.enum(PAYMENT_METHODS, {
    message: 'Forma de reintegro: CASH, QR, TRANSFER o CARD',
  }),
});

export const createQuoteBody = z.strictObject({ lines: z.array(saleLine).min(1).max(100) });

export const listQuotesQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.coerce.number().int().min(1).optional(),
});

export const convertQuoteBody = z.strictObject({
  payment,
  physicalInvoiceNumber,
  belowMarginAuthorization,
});

// Salida. Los campos de costo y margen son opcionales: sin el permiso no viajan (ADR-006 §4).
const totals = z.object({
  gross: z.string(),
  discount: z.string(),
  total: z.string(),
  iva: z.string(),
  it: z.string(),
});

const saleLineView = z.object({
  id: z.string(),
  productId: z.string(),
  sku: z.string(),
  name: z.string(),
  quantity: z.number(),
  locationId: z.string(),
  unitPrice: z.string(),
  gross: z.string(),
  discount: z.string(),
  net: z.string(),
  ivaRate: z.string(),
  itRate: z.string(),
  iva: z.string(),
  it: z.string(),
  belowMinimum: z.boolean(),
  unitCost: z.string().optional(),
  cost: z.string().optional(),
  margin: z.string().optional(),
  minMargin: z.string().optional(),
  minMarginLevel: z.enum(['PRODUCT', 'CATEGORY', 'GLOBAL']).optional(),
});

const returnView = z.object({
  id: z.string(),
  branchId: z.string(),
  locationId: z.string(),
  reason: z.string(),
  userId: z.string(),
  createdAt: z.string(),
  refundTotal: z.string(),
  refundMethod: z.enum(PAYMENT_METHODS),
  items: z.array(
    z.object({
      saleItemId: z.string(),
      productId: z.string(),
      quantity: z.number(),
      refund: z.string(),
    }),
  ),
});

export const saleResponse = z.object({
  id: z.string(),
  number: z.number(),
  status: z.enum(['COMPLETED', 'VOIDED']),
  branchId: z.string(),
  sellerUserId: z.string(),
  sessionUserId: z.string(),
  createdAt: z.string(),
  physicalInvoiceNumber: z.string().nullable(),
  quoteId: z.string().nullable(),
  totals,
  payment: z.object({ method: z.enum(PAYMENT_METHODS), amount: z.string(), change: z.string() }),
  belowMinimum: z.boolean(),
  authorization: z
    .object({ method: z.enum(['SESSION']), reason: z.string(), authorizedByUserId: z.string() })
    .nullable(),
  voided: z.object({ reason: z.string(), byUserId: z.string(), at: z.string() }).nullable(),
  lines: z.array(saleLineView),
  returns: z.array(returnView),
});

const quoteLineView = z.object({
  productId: z.string(),
  sku: z.string(),
  name: z.string(),
  quantity: z.number(),
  unitPrice: z.string(),
  gross: z.string(),
  discount: z.string(),
  net: z.string(),
  iva: z.string(),
  it: z.string(),
});

export const quoteResponse = z.object({
  id: z.string(),
  number: z.number(),
  status: z.enum(['OPEN', 'CONVERTED']),
  branchId: z.string(),
  sellerUserId: z.string(),
  createdAt: z.string(),
  validUntil: z.string(),
  ivaRate: z.string(),
  itRate: z.string(),
  totals,
  lines: z.array(quoteLineView),
  saleId: z.string().nullable(),
});

export const quoteListResponse = z.object({ items: z.array(quoteResponse) });

// Lo que oculta cada permiso en cualquier respuesta con una venta. Sin producto.ver_costo no se ve
// ni el costo ni el margen (pedido del responsable, 2026-11-17).
export const COST_FIELDS = ['unitCost', 'cost', 'margin', 'minMargin', 'minMarginLevel'] as const;
export const MARGIN_FIELDS = ['margin', 'minMargin', 'minMarginLevel'] as const;
