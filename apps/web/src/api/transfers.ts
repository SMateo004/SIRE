import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

// Transferencias entre sucursales (OLEADA 2). Los campos de costo solo llegan con producto.ver_costo:
// son opcionales aquí y la pantalla los muestra solo si vienen.

export const TRANSFER_STATUSES = [
  'REQUESTED',
  'SENT',
  'RECEIVED',
  'PARTIALLY_RECEIVED',
  'CANCELLED',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const DIFFERENCE_ACTIONS = ['REPLENISH', 'WRITE_OFF', 'CLAIM'] as const;
export type DifferenceAction = (typeof DIFFERENCE_ACTIONS)[number];

const resolution = z.object({
  id: z.string(),
  action: z.enum(DIFFERENCE_ACTIONS),
  quantity: z.string(),
  reason: z.string(),
  byName: z.string(),
  at: z.string(),
  lossValue: z.string().nullable().optional(),
});
export type Resolution = z.infer<typeof resolution>;

const item = z.object({
  id: z.string(),
  lineNumber: z.number(),
  productId: z.string(),
  sku: z.string(),
  name: z.string(),
  quantityRequested: z.string(),
  quantitySent: z.string().nullable(),
  quantityReceived: z.string().nullable(),
  difference: z.string().nullable(),
  differenceReason: z.string().nullable(),
  pendingDifference: z.string().nullable(),
  resolutions: z.array(resolution),
  destinationLocation: z.string().nullable(),
  unitCost: z.string().nullable().optional(),
  lineCost: z.string().nullable().optional(),
});
export type TransferItem = z.infer<typeof item>;

const head = z.object({
  id: z.string(),
  number: z.number(),
  status: z.enum(TRANSFER_STATUSES),
  originBranchId: z.string(),
  originBranchName: z.string(),
  destinationBranchId: z.string(),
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
  can: z.object({
    send: z.boolean(),
    receive: z.boolean(),
    cancel: z.boolean(),
    resolve: z.boolean(),
    replenish: z.boolean(),
    writeOff: z.boolean(),
  }),
  totalCost: z.string().nullable().optional(),
});

const transfer = head.extend({ items: z.array(item) });
export type Transfer = z.infer<typeof transfer>;

const listing = z.object({
  items: z.array(head.extend({ itemCount: z.number() })),
  nextBefore: z.number().nullable(),
});
export type TransferRow = z.infer<typeof listing>['items'][number];

export interface TransferFilters {
  status?: TransferStatus | '';
  branchId?: string;
  direction?: 'in' | 'out' | '';
  pendingDifference?: boolean;
}

export function fetchTransfers(filters: TransferFilters = {}, before: number | null = null) {
  const params = new URLSearchParams({ limit: '50' });
  if (filters.status) params.set('status', filters.status);
  if (filters.branchId) {
    params.set('branchId', filters.branchId);
    if (filters.direction) params.set('direction', filters.direction);
  }
  if (filters.pendingDifference) params.set('pendingDifference', 'true');
  if (before !== null) params.set('before', String(before));
  return authedRequest(`/transferencias?${params.toString()}`, { schema: listing });
}

export const fetchTransfer = (id: string) =>
  authedRequest(`/transferencias/${encodeURIComponent(id)}`, { schema: transfer });

export const requestTransfer = (body: {
  originBranchId: string;
  destinationBranchId: string;
  note?: string;
  items: { productId: string; quantity: string }[];
}) =>
  authedRequest('/transferencias', { method: 'POST', idempotent: true, body, schema: transfer });

export const sendTransfer = (id: string, items: { itemId: string; quantity: string }[]) =>
  authedRequest(`/transferencias/${encodeURIComponent(id)}/enviar`, {
    method: 'POST',
    idempotent: true,
    body: { items },
    schema: transfer,
  });

export interface ReceiveLine {
  itemId: string;
  quantity: string;
  location?: string;
  newLocation?: boolean;
  differenceReason?: string;
}

export const receiveTransfer = (id: string, items: ReceiveLine[]) =>
  authedRequest(`/transferencias/${encodeURIComponent(id)}/recibir`, {
    method: 'POST',
    idempotent: true,
    body: { items },
    schema: transfer,
  });

export const cancelTransfer = (id: string, reason: string) =>
  authedRequest(`/transferencias/${encodeURIComponent(id)}/cancelar`, {
    method: 'POST',
    body: { reason },
    schema: transfer,
  });

export const resolveDifference = (
  id: string,
  body: { itemId: string; action: DifferenceAction; quantity: string; reason: string },
) =>
  authedRequest(`/transferencias/${encodeURIComponent(id)}/diferencia`, {
    method: 'POST',
    body,
    schema: transfer,
  });
