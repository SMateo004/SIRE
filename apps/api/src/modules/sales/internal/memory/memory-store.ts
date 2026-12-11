import { randomUUID } from 'node:crypto';
import type {
  MarginPolicy,
  SaleProduct,
  SaleSettings,
  StockMovementRequest,
} from '../domain/index.js';
import type {
  MovementReference,
  QuoteRecord,
  SaleRecord,
  SaleReturnRecord,
  SalesAuditContext,
  SalesAuditEvent,
  SalesPorts,
  SalesUnitOfWork,
} from '../ports.js';

// Implementación en memoria de los puertos, para los tests sin base de datos. La unidad de trabajo
// copia el estado al empezar y lo restaura si el trabajo falla: el mismo "todo o nada" que la
// transacción de PostgreSQL.

interface StockCell {
  locationId: string | null;
  available: number;
  unitCost: string | null;
}

export interface MemoryMovement extends StockMovementRequest {
  organizationId: string;
  branchId: string;
  reference: MovementReference;
}

export interface MemoryAuditEvent extends SalesAuditEvent {
  organizationId: string;
  actorUserId: string;
}

interface State {
  products: Map<string, SaleProduct & { organizationId: string }>;
  stock: Map<string, StockCell>;
  policies: Map<string, MarginPolicy[]>;
  settings: Map<string, SaleSettings>;
  sales: SaleRecord[];
  returns: SaleReturnRecord[];
  quotes: QuoteRecord[];
  movements: MemoryMovement[];
  audit: MemoryAuditEvent[];
  counters: Map<string, number>;
  names: Map<string, string>;
}

const key = (...parts: string[]) => parts.join('|');

export const DEFAULT_SETTINGS: SaleSettings = {
  taxes: { iva: '0.13', it: '0.03' },
  belowMarginRequiresAuthorization: false,
};

export class MemorySalesStore implements SalesUnitOfWork {
  private state: State = {
    products: new Map(),
    stock: new Map(),
    policies: new Map(),
    settings: new Map(),
    sales: [],
    returns: [],
    quotes: [],
    movements: [],
    audit: [],
    counters: new Map(),
    names: new Map(),
  };

  // Días con la caja cerrada (organización|sucursal|AAAA-MM-DD), para probar la regla de anulación.
  readonly closedDays = new Set<string>();

  // Falla inyectada para probar el "todo o nada".
  failOnMovement = false;

  // --- preparación de datos (solo tests) ---
  addProduct(organizationId: string, product: SaleProduct): void {
    this.state.products.set(product.id, { ...product, organizationId });
  }

  setStock(organizationId: string, branchId: string, productId: string, cell: StockCell): void {
    this.state.stock.set(key(organizationId, branchId, productId), { ...cell });
  }

  setPolicies(organizationId: string, policies: MarginPolicy[]): void {
    this.state.policies.set(organizationId, policies);
  }

  setSettings(organizationId: string, settings: SaleSettings): void {
    this.state.settings.set(organizationId, settings);
  }

  setName(id: string, name: string): void {
    this.state.names.set(id, name);
  }

  // --- lectura para las aserciones ---
  get movements(): readonly MemoryMovement[] {
    return this.state.movements;
  }

  get auditEvents(): readonly MemoryAuditEvent[] {
    return this.state.audit;
  }

  get salesCount(): number {
    return this.state.sales.length;
  }

  available(organizationId: string, branchId: string, productId: string): number | undefined {
    return this.state.stock.get(key(organizationId, branchId, productId))?.available;
  }

  async run<T>(context: SalesAuditContext, work: (ports: SalesPorts) => Promise<T>): Promise<T> {
    const snapshot = structuredClone(this.state);
    try {
      return await work(this.ports(context));
    } catch (error) {
      this.state = snapshot;
      throw error;
    }
  }

  private next(counter: string): number {
    const value = (this.state.counters.get(counter) ?? 0) + 1;
    this.state.counters.set(counter, value);
    return value;
  }

  private ports(context: SalesAuditContext): SalesPorts {
    const s = () => this.state;
    return {
      catalog: {
        productsForSale: (organizationId, ids) =>
          Promise.resolve(
            ids.flatMap((id): SaleProduct[] => {
              const stored = s().products.get(id);
              if (stored?.organizationId !== organizationId) return [];
              const { id: productId, sku, name, categoryId, status, priceStatus, price } = stored;
              return [{ id: productId, sku, name, categoryId, status, priceStatus, price }];
            }),
          ),
      },
      inventory: {
        stockForSale: (organizationId, branchId, ids) =>
          Promise.resolve(
            ids.flatMap((productId) => {
              const cell = s().stock.get(key(organizationId, branchId, productId));
              return cell ? [{ productId, ...cell }] : [];
            }),
          ),
        locationOf: (organizationId, branchId, productId) =>
          Promise.resolve(
            s().stock.get(key(organizationId, branchId, productId))?.locationId ?? null,
          ),
        record: (organizationId, branchId, movements, reference) => {
          if (this.failOnMovement) return Promise.reject(new Error('falla inyectada en el kardex'));
          for (const movement of movements) {
            const cellKey = key(organizationId, branchId, movement.productId);
            const cell = s().stock.get(cellKey) ?? {
              locationId: movement.locationId,
              available: 0,
              unitCost: movement.unitCost,
            };
            cell.available += movement.quantity;
            s().stock.set(cellKey, cell);
            s().movements.push({ ...movement, organizationId, branchId, reference });
          }
          return Promise.resolve();
        },
      },
      policies: {
        forProducts: (organizationId) => Promise.resolve(s().policies.get(organizationId) ?? []),
      },
      settings: {
        read: (organizationId) =>
          Promise.resolve(s().settings.get(organizationId) ?? DEFAULT_SETTINGS),
      },
      sales: {
        insert: (sale) => {
          const record: SaleRecord = {
            ...sale,
            id: randomUUID(),
            number: this.next(`sale|${sale.organizationId}`),
            status: 'COMPLETED',
            voided: null,
            lines: sale.lines.map((line) => ({ ...line, id: randomUUID() })),
          };
          s().sales.push(record);
          return Promise.resolve(structuredClone(record));
        },
        idByNumber: (organizationId, number) =>
          Promise.resolve(
            s().sales.find((x) => x.number === number && x.organizationId === organizationId)?.id ??
              null,
          ),
        find: (organizationId, id) => {
          const found = s().sales.find((x) => x.id === id && x.organizationId === organizationId);
          return Promise.resolve(found ? structuredClone(found) : null);
        },
        markVoided: (organizationId, id, voided) => {
          const found = s().sales.find((x) => x.id === id && x.organizationId === organizationId);
          if (found) {
            found.status = 'VOIDED';
            found.voided = voided;
          }
          return Promise.resolve();
        },
        isCashClosed: (organizationId, branchId, businessDate) =>
          Promise.resolve(this.closedDays.has(key(organizationId, branchId, businessDate))),
        returnsOf: (organizationId, saleId) =>
          Promise.resolve(
            structuredClone(
              s().returns.filter((r) => r.saleId === saleId && r.organizationId === organizationId),
            ),
          ),
        insertReturn: (record) => {
          const stored = { ...record, id: randomUUID() };
          s().returns.push(stored);
          return Promise.resolve(structuredClone(stored));
        },
      },
      quotes: {
        insert: (quote) => {
          const record: QuoteRecord = {
            ...quote,
            id: randomUUID(),
            number: this.next(`quote|${quote.organizationId}`),
            status: 'OPEN',
            saleId: null,
          };
          s().quotes.push(record);
          return Promise.resolve(structuredClone(record));
        },
        find: (organizationId, id) => {
          const found = s().quotes.find((x) => x.id === id && x.organizationId === organizationId);
          return Promise.resolve(found ? structuredClone(found) : null);
        },
        list: (organizationId, branchId, page) =>
          Promise.resolve(
            structuredClone(
              s()
                .quotes.filter(
                  (q) =>
                    q.organizationId === organizationId &&
                    q.branchId === branchId &&
                    (page.beforeNumber === undefined || q.number < page.beforeNumber),
                )
                .sort((a, b) => b.number - a.number)
                .slice(0, page.limit),
            ),
          ),
        markConverted: (organizationId, id, saleId) => {
          const found = s().quotes.find((x) => x.id === id && x.organizationId === organizationId);
          if (found) {
            found.status = 'CONVERTED';
            found.saleId = saleId;
          }
          return Promise.resolve();
        },
      },
      audit: {
        record: (event) => {
          s().audit.push({
            ...event,
            organizationId: context.organizationId,
            actorUserId: context.actorUserId,
          });
          return Promise.resolve();
        },
      },
      directory: {
        namesForPrint: (organizationId, branchId, userId) =>
          Promise.resolve({
            organizationName: s().names.get(organizationId) ?? organizationId,
            branchName: s().names.get(branchId) ?? branchId,
            userName: s().names.get(userId) ?? userId,
          }),
      },
    };
  }
}
