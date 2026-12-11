import { REASON_MIN_LENGTH } from '@sisrep/shared';
import { z } from 'zod';
import { QUANTITY } from '../../inventory/index.js';

// Cantidades enteras como texto (ADR-004, D-14 sin responder): igual que ajustes y compras.
const quantity = z
  .string()
  .regex(QUANTITY, 'Cantidad entera')
  .refine((v) => !/^0+$/.test(v), 'La cantidad tiene que ser mayor que 0');
const quantityOrZero = z.string().regex(QUANTITY, 'Cantidad entera, 0 o más');
const reason = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, `El motivo es obligatorio: ${REASON_MIN_LENGTH} letras o más`)
  .max(500);

export const TRANSFER_STATUSES = [
  'REQUESTED',
  'SENT',
  'RECEIVED',
  'PARTIALLY_RECEIVED',
  'CANCELLED',
] as const;
export const TRANSFER_MAX_ITEMS = 200;

export const transferParams = z.strictObject({ id: z.uuid() });

export const requestBody = z.strictObject({
  originBranchId: z.uuid(),
  destinationBranchId: z.uuid(),
  note: z.string().trim().max(500).optional(),
  items: z
    .array(z.strictObject({ productId: z.uuid(), quantity }))
    .min(1, 'Agregue al menos un producto')
    .max(TRANSFER_MAX_ITEMS),
});

export const sendBody = z.strictObject({
  // Sin esto se envía todo lo pedido. Con esto, una cantidad menor por línea (nunca mayor).
  items: z
    .array(z.strictObject({ itemId: z.uuid(), quantity }))
    .max(TRANSFER_MAX_ITEMS)
    .optional(),
});

export const receiveBody = z.strictObject({
  items: z
    .array(
      z.strictObject({
        itemId: z.uuid(),
        quantity: quantityOrZero,
        // Zona del destino. Obligatoria si el producto aún no tiene una en la sucursal.
        location: z.string().trim().min(1).max(60).optional(),
        // true = «Ubicación nueva…»: sin esto, la zona tiene que existir ya en la sucursal.
        newLocation: z.boolean().optional(),
        // Obligatorio si se recibe menos de lo enviado.
        differenceReason: reason.optional(),
      }),
    )
    .min(1)
    .max(TRANSFER_MAX_ITEMS),
});

export const cancelBody = z.strictObject({ reason });

export const DIFFERENCE_ACTIONS = ['REPLENISH', 'WRITE_OFF', 'CLAIM'] as const;

// Resolver (parte de) la diferencia de una línea. El motivo es obligatorio en las tres: en un reclamo
// es la nota.
export const resolveBody = z.strictObject({
  itemId: z.uuid(),
  action: z.enum(DIFFERENCE_ACTIONS),
  quantity,
  reason,
});

export const listQuery = z.strictObject({
  status: z.enum(TRANSFER_STATUSES).optional(),
  // Sucursal de origen o de destino.
  branchId: z.uuid().optional(),
  // «in»: las que llegan a la sucursal; «out»: las que salen. Con branchId.
  direction: z.enum(['in', 'out']).optional(),
  // Solo con diferencia pendiente.
  pendingDifference: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/, 'limit entero de 1 a 200')
    .transform(Number)
    .refine((n) => n >= 1 && n <= 200, 'limit entero de 1 a 200')
    .optional(),
  // Número de la última transferencia de la página anterior (orden: más nueva primero).
  before: z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .optional(),
});

export const TRANSFER_COST_FIELDS = ['unitCost', 'lineCost', 'totalCost', 'lossValue'] as const;

export const differenceResolutionView = z.object({
  id: z.uuid(),
  action: z.enum(DIFFERENCE_ACTIONS),
  quantity: z.string(),
  reason: z.string(),
  byName: z.string(),
  at: z.string(),
  lossValue: z.string().nullable().optional().describe('Solo con producto.ver_costo'),
});

export const transferItemView = z.object({
  id: z.uuid(),
  lineNumber: z.number().int(),
  productId: z.uuid(),
  sku: z.string(),
  name: z.string(),
  quantityRequested: z.string(),
  quantitySent: z.string().nullable(),
  quantityReceived: z.string().nullable(),
  // Enviado − recibido, pendiente en EN_TRÁNSITO del destino; null mientras no se recibe.
  difference: z.string().nullable(),
  differenceReason: z.string().nullable(),
  // Lo que sigue en EN_TRÁNSITO: diferencia − reposiciones − bajas. null mientras no se recibe.
  pendingDifference: z.string().nullable(),
  resolutions: z.array(differenceResolutionView),
  destinationLocation: z.string().nullable(),
  unitCost: z.string().nullable().optional().describe('Solo con producto.ver_costo'),
  lineCost: z.string().nullable().optional().describe('Solo con producto.ver_costo'),
});

export const transferView = z.object({
  id: z.uuid(),
  number: z.number().int(),
  status: z.enum(TRANSFER_STATUSES),
  originBranchId: z.uuid(),
  originBranchName: z.string(),
  destinationBranchId: z.uuid(),
  destinationBranchName: z.string(),
  note: z.string().nullable(),
  requestedAt: z.string(),
  requestedByName: z.string(),
  sentAt: z.string().nullable(),
  sentByName: z.string().nullable(),
  receivedAt: z.string().nullable(),
  receivedByName: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelledByName: z.string().nullable(),
  cancelReason: z.string().nullable(),
  hasPendingDifference: z.boolean(),
  // Qué puede hacer quien pregunta: la pantalla solo habilita esto y la API lo exige igual.
  can: z.object({
    send: z.boolean(),
    receive: z.boolean(),
    cancel: z.boolean(),
    // Reclamar (transferencia.resolver en el destino); reponer pide además el origen; dar de baja,
    // además stock.ajustar en el destino.
    resolve: z.boolean(),
    replenish: z.boolean(),
    writeOff: z.boolean(),
  }),
  totalCost: z.string().nullable().optional().describe('Solo con producto.ver_costo'),
  items: z.array(transferItemView),
});

export const transferListResponse = z.object({
  items: z.array(transferView.omit({ items: true }).extend({ itemCount: z.number().int() })),
  nextBefore: z.number().int().nullable(),
});
