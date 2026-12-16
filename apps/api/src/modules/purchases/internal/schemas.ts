import { z } from 'zod';
import { isPositiveCostText, LOCATION_MAX_LENGTH } from '@sisrep/shared';

// Todo en BOB (decisión 25). Cantidades enteras y costos con punto decimal, como texto (ADR-004).
const QUANTITY = /^\d{1,11}$/;
const UNIT_COST = /^\d{1,12}(\.\d{1,4})?$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const notZero = (value: string) => !/^0+(\.0+)?$/.test(value);

export const purchaseBody = z.strictObject({
  branchId: z.uuid(),
  supplierName: z.string().trim().min(1).max(200).optional(),
  supplierDocument: z.string().trim().min(1).max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        quantity: z.string().regex(QUANTITY, 'Cantidad entera').refine(notZero, 'Mayor que 0'),
        unitCost: z
          .string()
          .regex(UNIT_COST, 'Costo con punto decimal y hasta 4 decimales')
          .refine(isPositiveCostText, 'El costo unitario tiene que ser mayor que 0'),
        location: z.string().trim().min(1).max(LOCATION_MAX_LENGTH).optional(),
      }),
    )
    .min(1)
    .max(200),
  extraCosts: z
    .array(
      z.strictObject({
        kind: z.enum(['FREIGHT', 'CUSTOMS', 'OTHER']),
        description: z.string().trim().min(1).max(200).optional(),
        amount: z
          .string()
          .regex(AMOUNT, 'Importe con punto decimal y hasta 2 decimales')
          .refine(notZero, 'Mayor que 0'),
        allocation: z.enum(['BY_VALUE', 'BY_UNIT']),
      }),
    )
    .max(20)
    .default([]),
});

export const purchaseParams = z.strictObject({ id: z.uuid() });

export const purchaseItemResponse = z.object({
  lineNumber: z.number().int(),
  productId: z.uuid(),
  quantity: z.string(),
  location: z.string(),
  movementId: z.uuid(),
  unitCost: z.string().optional().describe('Solo con producto.ver_costo'),
  allocatedExtra: z.string().optional().describe('Solo con producto.ver_costo'),
  realUnitCost: z.string().optional().describe('Solo con producto.ver_costo'),
});

const marginWarning = z.object({
  productId: z.uuid(),
  price: z.string().describe('Precio vigente'),
  margin: z.string().describe('Margen con el costo promedio nuevo, como fracción del precio'),
  minMargin: z.string(),
  level: z.enum(['PRODUCT', 'CATEGORY', 'GLOBAL']),
});

/** El aviso de margen: solo con margen.ver. No bloquea la compra. */
export const PURCHASE_MARGIN_FIELDS = ['marginWarnings', 'margin', 'minMargin'] as const;

export const marginPreviewResponse = z.object({
  marginWarnings: z.array(marginWarning).optional().describe('Solo con margen.ver'),
});

export const purchaseResponse = z.object({
  marginWarnings: z
    .array(marginWarning)
    .optional()
    .describe('Solo al registrar y con margen.ver: precios que quedan bajo el margen mínimo'),
  id: z.uuid(),
  branchId: z.uuid(),
  status: z.enum(['DRAFT', 'CONFIRMED', 'VOIDED']),
  supplierName: z.string().nullable(),
  supplierDocument: z.string().nullable(),
  notes: z.string().nullable(),
  createdBy: z.uuid(),
  createdAt: z.string(),
  items: z.array(purchaseItemResponse),
  extraCosts: z
    .array(
      z.object({
        kind: z.enum(['FREIGHT', 'CUSTOMS', 'OTHER']),
        description: z.string().nullable(),
        amount: z.string(),
        allocation: z.enum(['BY_VALUE', 'BY_UNIT']),
      }),
    )
    .optional()
    .describe('Solo con producto.ver_costo'),
});

/** Campos con costos: el interceptor los quita sin producto.ver_costo (ADR-006 §4). */
export const PURCHASE_COST_FIELDS = [
  'unitCost',
  'allocatedExtra',
  'realUnitCost',
  'extraCosts',
] as const;
