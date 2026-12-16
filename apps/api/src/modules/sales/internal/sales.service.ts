import { Inject, Injectable } from '@nestjs/common';
import { todayInBolivia } from './daily-report.service.js';
import {
  type PaymentMethod,
  planReturn,
  planVoid,
  priceSale,
  type SaleForReversal,
  type SaleLineInput,
  SaleRuleError,
  settlePayment,
} from './domain/index.js';
import {
  auditContextOf,
  SALES_CLOCK,
  SALES_UNIT_OF_WORK,
  type SaleRecord,
  type SaleReturnRecord,
  type SalesActor,
  type SalesClock,
  type SalesPorts,
  type SalesUnitOfWork,
} from './ports.js';

export interface SaleDetail {
  sale: SaleRecord;
  returns: SaleReturnRecord[];
}

export interface CreateSaleInput {
  lines: readonly { productId: string; quantity: number; discount?: string | undefined }[];
  payment: { method: PaymentMethod; amount: string };
  physicalInvoiceNumber?: string | null | undefined;
  belowMarginAuthorization?: { reason: string } | undefined;
}

export interface CompleteSaleOptions {
  payment: { method: PaymentMethod; amount: string };
  physicalInvoiceNumber?: string | null | undefined;
  belowMarginAuthorization?: { reason: string } | undefined;
  quoteId?: string;
  /**
   * Autor de la venta cuando no es quien la registra: al convertir una cotización, quien la armó
   * (D-06: la venta queda a nombre del vendedor). Solo lo fija el servicio, nunca el cliente HTTP.
   */
  sellerUserId?: string;
}

export interface ReturnInput {
  items: readonly { saleItemId: string; quantity: number }[];
  reason: string;
  branchId: string;
  /** Obligatoria salvo con la regla sales.return_location = PRODUCT_ZONE. */
  locationId?: string | undefined;
  /** Cómo se reintegró el dinero: el cierre de caja resta del efectivo solo lo devuelto en CASH. */
  refundMethod: PaymentMethod;
}

const saleNotFound = () => new SaleRuleError('SALE_NOT_FOUND', 'La venta no existe.');

// Casos de uso de la venta (FLUJOS F7 y F8). Cada uno corre en una unidad de trabajo: la venta, sus
// movimientos de kardex y su auditoría se escriben juntos o no se escribe nada.
@Injectable()
export class SalesService {
  constructor(
    @Inject(SALES_UNIT_OF_WORK) private readonly uow: SalesUnitOfWork,
    @Inject(SALES_CLOCK) private readonly clock: SalesClock,
  ) {}

  create(actor: SalesActor, input: CreateSaleInput): Promise<SaleDetail> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const ids = input.lines.map((l) => l.productId);
      const products = await ports.catalog.productsForSale(actor.organizationId, ids);
      const lines = input.lines.map((line): SaleLineInput => {
        const product = products.find((p) => p.id === line.productId);
        if (!product) {
          throw new SaleRuleError('PRODUCT_NOT_FOUND', 'Uno de los productos no existe.');
        }
        return { product, quantity: line.quantity, discount: line.discount ?? '0' };
      });
      return this.complete(ports, actor, lines, input);
    });
  }

  // Valoriza, cobra, guarda, descuenta stock y audita. Lo usa también la conversión de cotizaciones,
  // dentro de su misma unidad de trabajo.
  async complete(
    ports: SalesPorts,
    actor: SalesActor,
    lines: readonly SaleLineInput[],
    options: CompleteSaleOptions,
  ): Promise<SaleDetail> {
    const org = actor.organizationId;
    const products = lines.map((l) => l.product);
    // Un solo instante para la venta: su fecha y las tasas que congela son las de ese momento.
    const now = this.clock.now();
    const [stock, policies, settings, canDiscount, canAuthorizeBelowMargin] = await Promise.all([
      ports.inventory.stockForSale(
        org,
        actor.branchId,
        products.map((p) => p.id),
      ),
      ports.policies.forProducts(org, products),
      ports.settings.read(org, now),
      actor.can('venta.descuento'),
      actor.can('venta.bajo_margen'),
    ]);
    const priced = priceSale({
      lines,
      stock,
      policies,
      settings,
      actor: { canDiscount, canAuthorizeBelowMargin },
      ...(options.belowMarginAuthorization
        ? { authorization: options.belowMarginAuthorization }
        : {}),
    });
    const payment = settlePayment(priced.totals.total, options.payment);
    const invoice = options.physicalInvoiceNumber?.trim();

    const sale = await ports.sales.insert({
      organizationId: org,
      branchId: actor.branchId,
      sellerUserId: options.sellerUserId ?? actor.userId,
      sessionUserId: actor.userId,
      workstationId: null,
      customerId: null,
      createdAt: now,
      physicalInvoiceNumber: invoice ? invoice : null,
      quoteId: options.quoteId ?? null,
      totals: priced.totals,
      payment,
      belowMinimum: priced.belowMinimum,
      authorization: priced.authorization
        ? {
            method: 'SESSION' as const,
            reason: priced.authorization.reason,
            authorizedByUserId: actor.userId,
          }
        : null,
      lines: priced.lines,
    });
    await ports.inventory.record(org, actor.branchId, priced.movements, {
      kind: 'SALE',
      documentId: sale.id,
      reason: `Venta N.º ${sale.number}`,
      userId: actor.userId,
    });
    await ports.audit.record({
      action: 'sale.created',
      entityType: 'sale',
      entityId: sale.id,
      branchId: actor.branchId,
      after: {
        number: sale.number,
        total: sale.totals.total,
        belowMinimum: sale.belowMinimum,
        physicalInvoiceNumber: sale.physicalInvoiceNumber,
      },
    });
    if (priced.authorization) {
      await ports.audit.record({
        action: 'sale.below_margin_authorized',
        entityType: 'sale',
        entityId: sale.id,
        branchId: actor.branchId,
        reason: priced.authorization.reason,
        approverUserId: actor.userId,
      });
    }
    return { sale, returns: [] };
  }

  get(actor: SalesActor, id: string): Promise<SaleDetail> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const sale = await ports.sales.find(actor.organizationId, id);
      if (!sale || !(await actor.can('venta.crear', sale.branchId))) throw saleNotFound();
      return { sale, returns: await ports.sales.returnsOf(actor.organizationId, id) };
    });
  }

  /** La venta con ese número, con las mismas reglas que get: venta.crear en su sucursal. */
  getByNumber(actor: SalesActor, number: number): Promise<SaleDetail> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const id = await ports.sales.idByNumber(actor.organizationId, number);
      const sale = id ? await ports.sales.find(actor.organizationId, id) : null;
      if (!sale || !(await actor.can('venta.crear', sale.branchId))) throw saleNotFound();
      return { sale, returns: await ports.sales.returnsOf(actor.organizationId, sale.id) };
    });
  }

  void(actor: SalesActor, id: string, input: { reason: string }): Promise<SaleDetail> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const org = actor.organizationId;
      const sale = await ports.sales.find(org, id, { lock: true });
      if (!sale || !(await actor.can('venta.anular', sale.branchId))) throw saleNotFound();
      // Regla sales.void_window (por defecto, una venta de cualquier fecha).
      const now = this.clock.now();
      const rules = (await ports.settings.read(org, now)).rules;
      const window = rules?.voidWindow ?? 'ANY_DATE';
      if (window !== 'ANY_DATE') {
        const soldOn = todayInBolivia(sale.createdAt);
        if (window === 'SAME_DAY' && soldOn !== todayInBolivia(now)) {
          throw new SaleRuleError(
            'SALE_VOID_WINDOW_CLOSED',
            'Solo se anulan ventas de hoy. Para esta, registra una devolución.',
          );
        }
        if (
          window === 'OPEN_CASH' &&
          (await ports.sales.isCashClosed(org, sale.branchId, soldOn))
        ) {
          throw new SaleRuleError(
            'SALE_VOID_WINDOW_CLOSED',
            'La caja de ese día ya se cerró: la venta no se anula. Registra una devolución.',
          );
        }
      }
      const returns = await ports.sales.returnsOf(org, id);
      const plan = planVoid(forReversal(sale, returns), { reason: input.reason });
      const voided = { reason: plan.reason, byUserId: actor.userId, at: this.clock.now() };
      await ports.sales.markVoided(org, id, voided);
      await ports.inventory.record(org, sale.branchId, plan.movements, {
        kind: 'SALE_VOID',
        documentId: sale.id,
        reason: plan.reason,
        userId: actor.userId,
      });
      await ports.audit.record({
        action: 'sale.voided',
        entityType: 'sale',
        entityId: sale.id,
        branchId: sale.branchId,
        reason: plan.reason,
        after: { status: 'VOIDED' },
      });
      return { sale: { ...sale, status: 'VOIDED', voided }, returns };
    });
  }

  return(actor: SalesActor, id: string, input: ReturnInput): Promise<SaleDetail> {
    return this.uow.run(auditContextOf(actor), async (ports) => {
      const org = actor.organizationId;
      const sale = await ports.sales.find(org, id, { lock: true });
      // Se repone en la sucursal indicada: el permiso se pide ahí.
      if (!sale || !(await actor.can('venta.devolver', input.branchId))) throw saleNotFound();
      // H2: por defecto (el valor más estricto), también se pide en la sucursal de la venta, así quien
      // solo devuelve en otra sucursal no registra dinero de una venta ajena.
      const rules = (await ports.settings.read(org, this.clock.now())).rules;
      if (
        (rules?.returnPermission ?? 'SALE_AND_RESTOCK_BRANCH') === 'SALE_AND_RESTOCK_BRANCH' &&
        sale.branchId !== input.branchId &&
        !(await actor.can('venta.devolver', sale.branchId))
      ) {
        throw saleNotFound();
      }
      const returns = await ports.sales.returnsOf(org, id);
      // Regla sales.return_location: por defecto la ubicación la indica quien devuelve; con
      // PRODUCT_ZONE la pone la API, con la que el producto tiene hoy en la sucursal.
      let locationId = input.locationId;
      if ((rules?.returnLocation ?? 'INDICATED') === 'PRODUCT_ZONE') {
        const zones = new Set<string>();
        for (const line of input.items) {
          const item = sale.lines.find((l) => l.id === line.saleItemId);
          const zone = item
            ? await ports.inventory.locationOf(org, input.branchId, item.productId)
            : null;
          if (zone !== null) zones.add(zone);
        }
        if (zones.size > 1) {
          throw new SaleRuleError(
            'RETURN_LOCATION_MIXED',
            'Los productos están en ubicaciones distintas: devuélvelos por separado.',
          );
        }
        locationId = zones.size === 1 ? [...zones][0]! : locationId;
      }
      if (locationId === undefined) {
        throw new SaleRuleError(
          'RETURN_LOCATION_REQUIRED',
          'Indica la ubicación donde se repone la devolución.',
        );
      }
      const plan = planReturn(forReversal(sale, returns), {
        items: input.items,
        reason: input.reason,
        locationId,
      });
      for (const item of plan.items) {
        const location = await ports.inventory.locationOf(org, input.branchId, item.productId);
        // Sin ubicación en esa sucursal, el kardex la asigna con la indicada; con una, tiene que ser esa.
        if (location !== null && location !== locationId) {
          throw new SaleRuleError(
            'RETURN_LOCATION_MISMATCH',
            'La ubicación indicada no es la del producto en esa sucursal: cada producto tiene un solo lugar por sucursal.',
          );
        }
      }
      const stored = await ports.sales.insertReturn({
        organizationId: org,
        saleId: sale.id,
        branchId: input.branchId,
        locationId,
        reason: plan.reason,
        userId: actor.userId,
        createdAt: this.clock.now(),
        refundTotal: plan.refundTotal,
        refundMethod: input.refundMethod,
        items: plan.items,
      });
      await ports.inventory.record(org, input.branchId, plan.movements, {
        kind: 'SALE_RETURN',
        documentId: stored.id,
        reason: plan.reason,
        userId: actor.userId,
      });
      await ports.audit.record({
        action: 'sale.returned',
        entityType: 'sale_return',
        entityId: stored.id,
        branchId: input.branchId,
        reason: plan.reason,
        after: { saleId: sale.id, refundTotal: plan.refundTotal, refundMethod: input.refundMethod },
      });
      return { sale, returns: [...returns, stored] };
    });
  }
}

function forReversal(sale: SaleRecord, returns: readonly SaleReturnRecord[]): SaleForReversal {
  const returnedByItem = new Map<string, number>();
  for (const ret of returns) {
    for (const item of ret.items) {
      returnedByItem.set(
        item.saleItemId,
        (returnedByItem.get(item.saleItemId) ?? 0) + item.quantity,
      );
    }
  }
  return {
    status: sale.status,
    createdAt: sale.createdAt,
    items: sale.lines.map((line) => ({
      id: line.id,
      productId: line.productId,
      locationId: line.locationId,
      quantity: line.quantity,
      unitCost: line.unitCost,
      net: line.net,
    })),
    returnedByItem,
  };
}
