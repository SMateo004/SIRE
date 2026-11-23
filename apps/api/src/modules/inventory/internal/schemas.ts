import { z } from 'zod';

// Dinero y cantidades viajan como texto (ADR-004). Cantidades enteras [SUPUESTO del responsable,
// 2026-11-17]: sin productos fraccionables hasta que el dueño responda D-14.

export const QUANTITY = /^\d{1,11}$/;
export const SIGNED_QUANTITY = /^-?\d{1,11}$/;
export const UNIT_COST = /^\d{1,12}(\.\d{1,4})?$/;
const notZero = (value: string) => !/^-?0+$/.test(value);

export const locationText = z.string().trim().min(1).max(60);

// Sin producto, GET /stock va por páginas [SUPUESTO IC-18]: limit de 1 a 200 (100 por defecto) y el
// cursor opaco de la página anterior. Con producto no se pagina: cursor y limit no se aceptan.
export const stockQuery = z.strictObject({
  productId: z.uuid().optional(),
  branchId: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/, 'limit entero de 1 a 200')
    .transform(Number)
    .refine((n) => n >= 1 && n <= 200, 'limit entero de 1 a 200')
    .optional(),
  cursor: z.string().min(1).max(2000).optional(),
});

export const stockItem = z.object({
  productId: z.uuid(),
  productName: z.string(),
  sku: z.string(),
  branchId: z.uuid(),
  branchName: z.string(),
  location: z.string(),
  quantity: z.string(),
  averageCost: z.string().nullable().optional().describe('Solo con producto.ver_costo'),
});
export const stockResponse = z.object({
  items: z.array(stockItem),
  // Cursor de la página siguiente; null en la última, y siempre null con productId.
  nextCursor: z.string().nullable(),
});

export const adjustmentBody = z.strictObject({
  productId: z.uuid(),
  branchId: z.uuid(),
  quantity: z
    .string()
    .regex(SIGNED_QUANTITY, 'Cantidad entera, positiva para entrar y negativa para sacar')
    .refine(notZero, 'La cantidad no puede ser 0'),
  reason: z.string().trim().min(3).max(500),
  location: locationText.optional(),
  unitCost: z
    .string()
    .regex(UNIT_COST, 'Costo con punto decimal y hasta 4 decimales')
    .optional()
    .describe(
      'Solo para la primera entrada de un producto sin costo en la sucursal; exige compra.registrar_costo',
    ),
});

export const adjustmentResponse = z.object({
  movementId: z.uuid(),
  productId: z.uuid(),
  branchId: z.uuid(),
  quantity: z.string(),
  location: z.string(),
  stockAfter: z.string(),
  unitCost: z.string().optional().describe('Solo con producto.ver_costo'),
  averageCost: z.string().nullable().optional().describe('Solo con producto.ver_costo'),
});

export const kardexParams = z.strictObject({ id: z.uuid() });
export const kardexQuery = z.strictObject({ branchId: z.uuid().optional() });

export const kardexEntry = z.object({
  id: z.uuid(),
  type: z.enum([
    'PURCHASE_ENTRY',
    'SALE_EXIT',
    'ADJUSTMENT',
    'RETURN',
    'CANCELLATION',
    'INITIAL_STOCK',
  ]),
  quantity: z.string(),
  unitCost: z.string().optional().describe('Solo con producto.ver_costo'),
  location: z.string(),
  reason: z.string(),
  referenceType: z.string().nullable(),
  referenceId: z.uuid().nullable(),
  reversesMovementId: z.uuid().nullable(),
  userId: z.uuid(),
  createdAt: z.string(),
});
export const kardexResponse = z.object({
  productId: z.uuid(),
  branchId: z.uuid(),
  stock: z.string(),
  movements: z.array(kardexEntry),
});
