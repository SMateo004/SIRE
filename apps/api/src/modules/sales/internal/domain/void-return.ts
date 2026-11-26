import { DEFAULT_TIME_ZONE, money, toMoneyText } from '@sisrep/shared';
import { SaleRuleError } from './errors.js';
import { assertQuantity } from './sale.js';
import type { StockMovementRequest } from './types.js';

export interface SoldItem {
  id: string;
  productId: string;
  // Ubicación de la que salió la mercadería.
  locationId: string;
  quantity: number;
  // Costo congelado en la venta.
  unitCost: string;
  net: string;
}

export interface SaleForReversal {
  status: 'COMPLETED' | 'VOIDED';
  createdAt: Date;
  items: readonly SoldItem[];
  // Unidades ya devueltas por ítem.
  returnedByItem: ReadonlyMap<string, number>;
}

export function requireReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed === '') {
    throw new SaleRuleError('REASON_REQUIRED', 'El motivo es obligatorio.');
  }
  return trimmed;
}

const localDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Anulación: misma jornada, venta completa, motivo y movimiento inverso (FLUJOS F8). Una venta
// anulada no se anula dos veces; con devoluciones ya no se anula: se devuelve el resto [SUPUESTO].
export function planVoid(
  sale: SaleForReversal,
  request: { reason: string; now: Date },
): { reason: string; movements: StockMovementRequest[] } {
  if (sale.status === 'VOIDED') {
    throw new SaleRuleError('SALE_ALREADY_VOIDED', 'La venta ya está anulada.');
  }
  const reason = requireReason(request.reason);
  if ([...sale.returnedByItem.values()].some((qty) => qty > 0)) {
    throw new SaleRuleError(
      'SALE_HAS_RETURNS',
      'La venta tiene devoluciones: registre la devolución del resto en lugar de anularla.',
    );
  }
  if (localDay.format(sale.createdAt) !== localDay.format(request.now)) {
    throw new SaleRuleError(
      'VOID_WINDOW_CLOSED',
      'Solo se anula una venta el mismo día: después, registre una devolución.',
    );
  }
  return {
    reason,
    movements: sale.items.map((item) => ({
      productId: item.productId,
      locationId: item.locationId,
      quantity: item.quantity,
      unitCost: item.unitCost,
      type: 'SALE_VOID' as const,
    })),
  };
}

export interface ReturnRequest {
  items: readonly { saleItemId: string; quantity: number }[];
  reason: string;
  // Ubicación donde se repone, ya validada contra la sucursal indicada.
  locationId: string;
}

export interface PlannedReturn {
  reason: string;
  items: { saleItemId: string; productId: string; quantity: number; refund: string }[];
  refundTotal: string;
  movements: StockMovementRequest[];
}

// Devolución parcial o total: repone en la ubicación indicada, al costo congelado. El reembolso es la
// diferencia de dos prorrateos acumulados, para que todas las devoluciones de una línea sumen su neto.
export function planReturn(sale: SaleForReversal, request: ReturnRequest): PlannedReturn {
  if (sale.status === 'VOIDED') {
    throw new SaleRuleError('SALE_VOIDED', 'La venta está anulada: no admite devoluciones.');
  }
  const reason = requireReason(request.reason);
  if (request.items.length === 0) {
    throw new SaleRuleError('EMPTY_SALE', 'Indique qué productos se devuelven.');
  }
  const seen = new Set<string>();
  const items = request.items.map((line) => {
    assertQuantity(line.quantity);
    const item = sale.items.find((i) => i.id === line.saleItemId);
    if (!item || seen.has(line.saleItemId)) {
      throw new SaleRuleError(
        'SALE_ITEM_NOT_FOUND',
        'Uno de los productos no pertenece a la venta o está repetido.',
      );
    }
    seen.add(line.saleItemId);
    const already = sale.returnedByItem.get(item.id) ?? 0;
    if (already + line.quantity > item.quantity) {
      throw new SaleRuleError(
        'RETURN_EXCEEDS_SOLD',
        `Se vendieron ${item.quantity} y ya se devolvieron ${already}: no se pueden devolver ${line.quantity} más.`,
      );
    }
    const net = money(item.net);
    const refundedBefore = net.mul(already).div(item.quantity).toDecimalPlaces(4);
    const refundedAfter = net
      .mul(already + line.quantity)
      .div(item.quantity)
      .toDecimalPlaces(4);
    return {
      item,
      quantity: line.quantity,
      refund: refundedAfter.minus(refundedBefore),
    };
  });

  return {
    reason,
    items: items.map(({ item, quantity, refund }) => ({
      saleItemId: item.id,
      productId: item.productId,
      quantity,
      refund: toMoneyText(refund),
    })),
    refundTotal: toMoneyText(items.reduce((acc, i) => acc.plus(i.refund), money('0'))),
    movements: items.map(({ item, quantity }) => ({
      productId: item.productId,
      locationId: request.locationId,
      quantity,
      unitCost: item.unitCost,
      type: 'SALE_RETURN' as const,
    })),
  };
}
