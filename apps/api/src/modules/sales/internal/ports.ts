import type { PermissionKey } from '@sisrep/shared';
import type {
  MarginPolicy,
  PaymentMethod,
  PricedSaleLine,
  QuoteLine,
  SaleProduct,
  SaleSettings,
  StockLine,
  StockMovementRequest,
} from './domain/index.js';

// Puertos del módulo de ventas. El dominio no los conoce; los servicios los usan dentro de una unidad
// de trabajo, que en PostgreSQL es una transacción y en los tests es un almacén en memoria.

export interface SaleLineRecord extends PricedSaleLine {
  id: string;
}

export interface SaleRecord {
  id: string;
  organizationId: string;
  branchId: string;
  number: number;
  status: 'COMPLETED' | 'VOIDED';
  // Sin PIN (piloto mínimo), vendedor y usuario de la sesión coinciden; la estación es nula.
  sellerUserId: string;
  sessionUserId: string;
  workstationId: string | null;
  // CRM en la etapa 2: nulo en todo el piloto.
  customerId: string | null;
  createdAt: Date;
  physicalInvoiceNumber: string | null;
  quoteId: string | null;
  totals: { gross: string; discount: string; total: string; iva: string; it: string };
  payment: { method: PaymentMethod; amount: string; change: string };
  belowMinimum: boolean;
  authorization: { method: 'SESSION'; reason: string; authorizedByUserId: string } | null;
  voided: { reason: string; byUserId: string; at: Date } | null;
  lines: SaleLineRecord[];
}

export type NewSale = Omit<SaleRecord, 'id' | 'number' | 'lines' | 'voided' | 'status'> & {
  lines: PricedSaleLine[];
};

export interface SaleReturnRecord {
  id: string;
  organizationId: string;
  saleId: string;
  branchId: string;
  locationId: string;
  reason: string;
  userId: string;
  createdAt: Date;
  refundTotal: string;
  refundMethod: PaymentMethod;
  items: { saleItemId: string; productId: string; quantity: number; refund: string }[];
}

export interface QuoteRecord {
  id: string;
  organizationId: string;
  branchId: string;
  number: number;
  status: 'OPEN' | 'CONVERTED';
  sellerUserId: string;
  createdAt: Date;
  validUntil: Date;
  ivaRate: string;
  itRate: string;
  totals: { gross: string; discount: string; total: string; iva: string; it: string };
  lines: QuoteLine[];
  saleId: string | null;
}

export type NewQuote = Omit<QuoteRecord, 'id' | 'number' | 'status' | 'saleId'>;

export interface MovementReference {
  kind: 'SALE' | 'SALE_VOID' | 'SALE_RETURN';
  // Venta o devolución que origina el movimiento.
  documentId: string;
  reason: string;
  userId: string;
}

export interface CatalogPort {
  productsForSale(organizationId: string, productIds: readonly string[]): Promise<SaleProduct[]>;
}

// Lo implementa el módulo de inventario (HITO 5). Ventas no escribe saldos: pide movimientos.
export interface InventoryPort {
  // Bloquea los saldos de esos productos en la sucursal hasta el fin de la transacción.
  stockForSale(
    organizationId: string,
    branchId: string,
    productIds: readonly string[],
  ): Promise<StockLine[]>;
  // Ubicación única del producto en la sucursal (ADR-016), o nula.
  locationOf(organizationId: string, branchId: string, productId: string): Promise<string | null>;
  record(
    organizationId: string,
    branchId: string,
    movements: readonly StockMovementRequest[],
    reference: MovementReference,
  ): Promise<void>;
}

export interface MarginPolicyPort {
  forProducts(
    organizationId: string,
    products: readonly { id: string; categoryId: string | null }[],
  ): Promise<MarginPolicy[]>;
}

export interface SalesSettingsPort {
  /** Configuración vigente en el instante `at`: las tasas son las de esa vigencia (ADR-015). */
  read(organizationId: string, at: Date): Promise<SaleSettings>;
}

export interface SaleRepository {
  insert(sale: NewSale): Promise<SaleRecord>;
  /** Id de la venta con ese número en la organización (el número es único), o null. */
  idByNumber(organizationId: string, number: number): Promise<string | null>;
  find(
    organizationId: string,
    id: string,
    options?: { lock?: boolean },
  ): Promise<SaleRecord | null>;
  markVoided(
    organizationId: string,
    id: string,
    voided: NonNullable<SaleRecord['voided']>,
  ): Promise<void>;
  returnsOf(organizationId: string, saleId: string): Promise<SaleReturnRecord[]>;
  /** ¿Hay un cierre de caja de ese día (AAAA-MM-DD, hora de Bolivia) en esa sucursal? */
  isCashClosed(organizationId: string, branchId: string, businessDate: string): Promise<boolean>;
  insertReturn(record: Omit<SaleReturnRecord, 'id'>): Promise<SaleReturnRecord>;
}

export interface QuoteRepository {
  insert(quote: NewQuote): Promise<QuoteRecord>;
  find(
    organizationId: string,
    id: string,
    options?: { lock?: boolean },
  ): Promise<QuoteRecord | null>;
  list(
    organizationId: string,
    branchId: string,
    page: { limit: number; beforeNumber?: number },
  ): Promise<QuoteRecord[]>;
  markConverted(organizationId: string, id: string, saleId: string): Promise<void>;
}

export type SalesAuditAction =
  | 'sale.created'
  | 'sale.below_margin_authorized'
  | 'sale.voided'
  | 'sale.returned'
  | 'quote.created'
  | 'quote.converted';

export interface SalesAuditEvent {
  action: SalesAuditAction;
  entityType: 'sale' | 'sale_return' | 'quote';
  entityId: string;
  branchId: string;
  after?: Record<string, unknown>;
  reason?: string;
  // Quien autorizó, si no es el actor (venta bajo margen).
  approverUserId?: string;
}

export interface SalesAuditPort {
  record(event: SalesAuditEvent): Promise<void>;
}

export interface DirectoryPort {
  namesForPrint(
    organizationId: string,
    branchId: string,
    userId: string,
  ): Promise<{ organizationName: string; branchName: string; userName: string }>;
}

export interface SalesPorts {
  catalog: CatalogPort;
  inventory: InventoryPort;
  policies: MarginPolicyPort;
  settings: SalesSettingsPort;
  sales: SaleRepository;
  quotes: QuoteRepository;
  audit: SalesAuditPort;
  directory: DirectoryPort;
}

// Contexto de auditoría de la petición (ADR-021 §3).
export interface SalesAuditContext {
  organizationId: string;
  actorUserId: string;
  branchId: string;
  requestId: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface SalesUnitOfWork {
  // Todo o nada: si `work` falla, no queda nada escrito (ni venta, ni kardex, ni auditoría).
  run<T>(context: SalesAuditContext, work: (ports: SalesPorts) => Promise<T>): Promise<T>;
}

export const SALES_UNIT_OF_WORK = Symbol('SALES_UNIT_OF_WORK');
export const SALES_CLOCK = Symbol('SALES_CLOCK');

export interface SalesClock {
  now(): Date;
}

// Quién actúa: usuario de la sesión y su sucursal activa. `can` responde por una sucursal (por
// defecto, la activa); los permisos de ventas son de sucursal (catálogo de permisos).
export interface SalesActor {
  organizationId: string;
  userId: string;
  branchId: string;
  requestId: string | null;
  ip: string | null;
  userAgent: string | null;
  can(key: PermissionKey, branchId?: string): Promise<boolean>;
}

export function auditContextOf(actor: SalesActor): SalesAuditContext {
  return {
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    branchId: actor.branchId,
    requestId: actor.requestId,
    ip: actor.ip,
    userAgent: actor.userAgent,
  };
}
