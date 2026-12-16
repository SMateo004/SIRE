import type { RuleValues } from '@sisrep/shared';
// Datos que el dominio de ventas recibe de otros módulos (catálogo, inventario, configuración). Son
// valores planos: el dominio no sabe de dónde vienen ni toca la base.

export type MarginLevel = 'PRODUCT' | 'CATEGORY' | 'GLOBAL';

export interface MarginPolicy {
  level: MarginLevel;
  // Producto o categoría; nulo en GLOBAL.
  refId: string | null;
  // Fracción del precio, como texto con 4 decimales (ADR-017): '0.2000' = 20 %.
  minMargin: string;
}

export interface TaxRates {
  // IVA 13 % e IT 3 % por defecto, editables en organization_setting (decisión 11).
  iva: string;
  it: string;
}

export interface SaleSettings {
  taxes: TaxRates;
  // Interruptor del ADMIN (decisión 22, R-3): desactivado por defecto.
  belowMarginRequiresAuthorization: boolean;
  // Reglas que el dueño todavía no decidió (packages/shared/src/rule-settings.ts). Sin ellas, valen
  // los valores por defecto: lo que el sistema ya hacía y H2 en el más estricto.
  rules?: Partial<Pick<RuleValues, 'voidWindow' | 'returnLocation' | 'returnPermission'>>;
}

export interface SaleProduct {
  id: string;
  sku: string;
  name: string;
  categoryId: string | null;
  status: 'ACTIVE' | 'DISCONTINUED';
  priceStatus: 'PRICE_PENDING' | 'SELLABLE';
  // Precio aprobado vigente (F13); nulo mientras el precio está pendiente.
  price: string | null;
}

// Stock de un producto en la sucursal del vendedor, en su ubicación única (ADR-016).
export interface StockLine {
  productId: string;
  // Nula si el producto no tiene ubicación asignada en la sucursal.
  locationId: string | null;
  // Unidades enteras disponibles [SUPUESTO: unidades enteras hasta D-14].
  available: number;
  // Costo real promedio vigente (costo neto, sin crédito fiscal); nulo si no hay costo.
  unitCost: string | null;
}

export type MovementType = 'SALE' | 'SALE_VOID' | 'SALE_RETURN';

// Movimiento de kardex que la venta pide al inventario. Cantidad con signo: negativa sale de stock.
export interface StockMovementRequest {
  productId: string;
  locationId: string;
  quantity: number;
  unitCost: string;
  type: MovementType;
}

export interface SaleActorCapabilities {
  canDiscount: boolean;
  canAuthorizeBelowMargin: boolean;
}
