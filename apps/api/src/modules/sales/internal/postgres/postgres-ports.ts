import { Inject, Injectable } from '@nestjs/common';
import {
  appUser,
  branch,
  type Database,
  cashClose,
  marginPolicy,
  organization,
  organizationSetting,
  quote,
  quoteItem,
  sale,
  saleItem,
  salePayment,
  saleReturn,
  saleReturnItem,
  taxRule,
  type Transaction,
} from '@sisrep/db';
import { and, asc, desc, eq, inArray, lt, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '../../../../infra/audit/index.js';
import { DATABASE } from '../../../../infra/database/index.js';
import { readRuleValues } from '../../../../infra/settings/index.js';
import { StockService } from '../../../inventory/index.js';
import type { MarginPolicy, SaleSettings } from '../domain/index.js';
import type {
  CatalogPort,
  DirectoryPort,
  InventoryPort,
  MarginPolicyPort,
  QuoteRecord,
  QuoteRepository,
  SaleRecord,
  SaleRepository,
  SaleReturnRecord,
  SalesAuditContext,
  SalesAuditPort,
  SalesPorts,
  SalesSettingsPort,
  SalesUnitOfWork,
} from '../ports.js';
import {
  type CatalogFactory,
  postgresInventory,
  SALES_CATALOG_FACTORY,
} from './inventory-catalog.js';

// Cada caso de uso corre en una transacción: venta, kardex y auditoría se escriben juntos o nada.

const quantityOf = (text: string): number => Number(text);
const quantityText = (value: number): string => String(value);

// --- Configuración ----------------------------------------------------------------------------

// IVA e IT salen de tax_rule, versionada con vigencia (ADR-015, migración 0019): la tasa de una
// venta o cotización es la vigente en su instante. Sin ninguna vigencia, los valores de D-04. El
// interruptor de venta bajo margen sigue en organization_setting.
export const BELOW_MARGIN_SETTING = 'sales.below_margin_requires_authorization';
export const DEFAULT_SALE_SETTINGS: SaleSettings = {
  taxes: { iva: '0.13', it: '0.03' },
  belowMarginRequiresAuthorization: false,
};

/**
 * Tasas vigentes en `at`: por impuesto, la vigencia activa con el mayor valid_from que no lo supere.
 * Si falta alguna, se usan las dos de D-04: nunca se mezcla una tasa guardada con una por defecto.
 */
export async function taxesAt(
  db: Database | Transaction,
  organizationId: string,
  at: Date,
): Promise<{ iva: string; it: string } | null> {
  const rows = await db
    .selectDistinctOn([taxRule.name], { name: taxRule.name, rate: taxRule.rate })
    .from(taxRule)
    .where(
      and(
        eq(taxRule.organizationId, organizationId),
        eq(taxRule.active, true),
        lte(taxRule.validFrom, at),
      ),
    )
    .orderBy(taxRule.name, desc(taxRule.validFrom));
  const iva = rows.find((r) => r.name === 'IVA')?.rate;
  const it = rows.find((r) => r.name === 'IT')?.rate;
  return iva !== undefined && it !== undefined ? { iva, it } : null;
}

export function settingsPort(tx: Transaction): SalesSettingsPort {
  return {
    async read(organizationId, at) {
      const [rows, taxes] = await Promise.all([
        tx
          .select({ key: organizationSetting.key, value: organizationSetting.value })
          .from(organizationSetting)
          .where(
            and(
              eq(organizationSetting.organizationId, organizationId),
              eq(organizationSetting.key, BELOW_MARGIN_SETTING),
            ),
          ),
        taxesAt(tx, organizationId, at),
      ]);
      const below = z.boolean().safeParse(rows[0]?.value);
      // Un valor mal guardado no se adivina: vuelve al valor por defecto (apagado).
      return {
        taxes: taxes ?? DEFAULT_SALE_SETTINGS.taxes,
        belowMarginRequiresAuthorization: below.success
          ? below.data
          : DEFAULT_SALE_SETTINGS.belowMarginRequiresAuthorization,
        rules: await readRuleValues(tx, organizationId),
      };
    },
  };
}

export function policiesPort(tx: Transaction): MarginPolicyPort {
  return {
    async forProducts(organizationId, products) {
      const productIds = products.map((p) => p.id);
      const categoryIds = products.flatMap((p) => (p.categoryId ? [p.categoryId] : []));
      const rows = await tx
        .select()
        .from(marginPolicy)
        .where(
          and(
            eq(marginPolicy.organizationId, organizationId),
            or(
              eq(marginPolicy.level, 'GLOBAL'),
              productIds.length > 0 ? inArray(marginPolicy.productId, productIds) : undefined,
              categoryIds.length > 0 ? inArray(marginPolicy.categoryId, categoryIds) : undefined,
            ),
          ),
        );
      return rows.map((row): MarginPolicy => ({
        level: row.level,
        refId: row.productId ?? row.categoryId ?? null,
        minMargin: row.minMargin,
      }));
    },
  };
}

// --- Ventas -------------------------------------------------------------------------------------

export function salesRepository(tx: Transaction): SaleRepository {
  async function returnsOf(organizationId: string, saleId: string): Promise<SaleReturnRecord[]> {
    const returns = await tx
      .select()
      .from(saleReturn)
      .where(and(eq(saleReturn.organizationId, organizationId), eq(saleReturn.saleId, saleId)))
      .orderBy(asc(saleReturn.createdAt));
    if (returns.length === 0) return [];
    const items = await tx
      .select()
      .from(saleReturnItem)
      .where(
        inArray(
          saleReturnItem.saleReturnId,
          returns.map((r) => r.id),
        ),
      );
    return returns.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      saleId: r.saleId,
      branchId: r.branchId,
      locationId: r.locationId,
      reason: r.reason,
      userId: r.userId,
      createdAt: r.createdAt,
      refundTotal: r.refundTotal,
      refundMethod: r.refundMethod,
      items: items
        .filter((i) => i.saleReturnId === r.id)
        .map((i) => ({
          saleItemId: i.saleItemId,
          productId: i.productId,
          quantity: quantityOf(i.quantity),
          refund: i.refund,
        })),
    }));
  }

  return {
    async insert(input) {
      const [row] = await tx
        .insert(sale)
        .values({
          organizationId: input.organizationId,
          branchId: input.branchId,
          sellerUserId: input.sellerUserId,
          sessionUserId: input.sessionUserId,
          workstationId: input.workstationId,
          customerId: input.customerId,
          createdAt: input.createdAt,
          physicalInvoiceNumber: input.physicalInvoiceNumber,
          quoteId: input.quoteId,
          ...input.totals,
          belowMinimum: input.belowMinimum,
          authorizationMethod: input.authorization?.method ?? null,
          authorizationReason: input.authorization?.reason ?? null,
          authorizedByUserId: input.authorization?.authorizedByUserId ?? null,
        })
        .returning({ id: sale.id, number: sale.number });
      if (!row) throw new Error('La venta no se insertó');
      // Un pago por venta en el piloto; la tabla admite varios (cierre de caja, etapa 2).
      await tx.insert(salePayment).values({
        organizationId: input.organizationId,
        saleId: row.id,
        branchId: input.branchId,
        method: input.payment.method,
        amount: input.payment.amount,
        change: input.payment.change,
        createdAt: input.createdAt,
      });
      const lines = await tx
        .insert(saleItem)
        .values(
          input.lines.map((line, index) => ({
            organizationId: input.organizationId,
            saleId: row.id,
            lineNo: index + 1,
            productId: line.productId,
            skuSnapshot: line.sku,
            nameSnapshot: line.name,
            locationId: line.locationId,
            quantity: quantityText(line.quantity),
            unitPrice: line.unitPrice,
            gross: line.gross,
            discount: line.discount,
            net: line.net,
            unitCostSnapshot: line.unitCost,
            cost: line.cost,
            ivaRate: line.ivaRate,
            itRate: line.itRate,
            iva: line.iva,
            it: line.it,
            margin: line.margin,
            minMargin: line.minMargin,
            minMarginLevel: line.minMarginLevel,
            belowMinimum: line.belowMinimum,
          })),
        )
        .returning({ id: saleItem.id, lineNo: saleItem.lineNo });
      return {
        ...input,
        id: row.id,
        number: row.number,
        status: 'COMPLETED',
        voided: null,
        lines: input.lines.map((line, index) => ({
          ...line,
          id: lines.find((l) => l.lineNo === index + 1)?.id ?? '',
        })),
      };
    },

    async idByNumber(organizationId, number) {
      const [row] = await tx
        .select({ id: sale.id })
        .from(sale)
        .where(and(eq(sale.organizationId, organizationId), eq(sale.number, number)));
      return row?.id ?? null;
    },

    async find(organizationId, id, options) {
      const query = tx
        .select()
        .from(sale)
        .where(and(eq(sale.organizationId, organizationId), eq(sale.id, id)));
      const [row] = options?.lock ? await query.for('update') : await query;
      if (!row) return null;
      const items = await tx
        .select()
        .from(saleItem)
        .where(eq(saleItem.saleId, id))
        .orderBy(asc(saleItem.lineNo));
      const [payment] = await tx
        .select()
        .from(salePayment)
        .where(eq(salePayment.saleId, id))
        .orderBy(asc(salePayment.createdAt))
        .limit(1);
      if (!payment) throw new Error(`La venta ${row.number} no tiene pago`);
      return {
        id: row.id,
        organizationId: row.organizationId,
        branchId: row.branchId,
        number: row.number,
        status: row.status,
        sellerUserId: row.sellerUserId,
        sessionUserId: row.sessionUserId,
        workstationId: row.workstationId,
        customerId: row.customerId,
        createdAt: row.createdAt,
        physicalInvoiceNumber: row.physicalInvoiceNumber,
        quoteId: row.quoteId,
        totals: {
          gross: row.gross,
          discount: row.discount,
          total: row.total,
          iva: row.iva,
          it: row.it,
        },
        payment: { method: payment.method, amount: payment.amount, change: payment.change },
        belowMinimum: row.belowMinimum,
        authorization:
          row.authorizationMethod && row.authorizationReason && row.authorizedByUserId
            ? {
                method: row.authorizationMethod,
                reason: row.authorizationReason,
                authorizedByUserId: row.authorizedByUserId,
              }
            : null,
        voided:
          row.voidedAt && row.voidReason && row.voidedByUserId
            ? { reason: row.voidReason, byUserId: row.voidedByUserId, at: row.voidedAt }
            : null,
        lines: items.map((i) => ({
          id: i.id,
          productId: i.productId,
          sku: i.skuSnapshot,
          name: i.nameSnapshot,
          quantity: quantityOf(i.quantity),
          locationId: i.locationId,
          unitPrice: i.unitPrice,
          gross: i.gross,
          discount: i.discount,
          net: i.net,
          unitCost: i.unitCostSnapshot,
          cost: i.cost,
          ivaRate: i.ivaRate,
          itRate: i.itRate,
          iva: i.iva,
          it: i.it,
          margin: i.margin,
          minMargin: i.minMargin,
          minMarginLevel: i.minMarginLevel,
          belowMinimum: i.belowMinimum,
        })),
      } satisfies SaleRecord;
    },

    async markVoided(organizationId, id, voided) {
      await tx
        .update(sale)
        .set({
          status: 'VOIDED',
          voidReason: voided.reason,
          voidedByUserId: voided.byUserId,
          voidedAt: voided.at,
        })
        .where(and(eq(sale.organizationId, organizationId), eq(sale.id, id)));
    },

    returnsOf,

    async isCashClosed(organizationId, branchId, businessDate) {
      const [row] = await tx
        .select({ id: cashClose.id })
        .from(cashClose)
        .where(
          and(
            eq(cashClose.organizationId, organizationId),
            eq(cashClose.branchId, branchId),
            eq(cashClose.businessDate, businessDate),
          ),
        )
        .limit(1);
      return row !== undefined;
    },

    async insertReturn(record) {
      const [row] = await tx
        .insert(saleReturn)
        .values({
          organizationId: record.organizationId,
          saleId: record.saleId,
          branchId: record.branchId,
          locationId: record.locationId,
          reason: record.reason,
          userId: record.userId,
          createdAt: record.createdAt,
          refundTotal: record.refundTotal,
          refundMethod: record.refundMethod,
        })
        .returning({ id: saleReturn.id });
      if (!row) throw new Error('La devolución no se insertó');
      await tx.insert(saleReturnItem).values(
        record.items.map((item) => ({
          organizationId: record.organizationId,
          saleReturnId: row.id,
          saleItemId: item.saleItemId,
          productId: item.productId,
          quantity: quantityText(item.quantity),
          refund: item.refund,
        })),
      );
      return { ...record, id: row.id };
    },
  };
}

// --- Cotizaciones -------------------------------------------------------------------------------

export function quotesRepository(tx: Transaction): QuoteRepository {
  async function load(rows: (typeof quote.$inferSelect)[]): Promise<QuoteRecord[]> {
    if (rows.length === 0) return [];
    const items = await tx
      .select()
      .from(quoteItem)
      .where(
        inArray(
          quoteItem.quoteId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(asc(quoteItem.lineNo));
    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      branchId: row.branchId,
      number: row.number,
      status: row.status,
      sellerUserId: row.sellerUserId,
      createdAt: row.createdAt,
      validUntil: row.validUntil,
      ivaRate: row.ivaRate,
      itRate: row.itRate,
      totals: {
        gross: row.gross,
        discount: row.discount,
        total: row.total,
        iva: row.iva,
        it: row.it,
      },
      saleId: row.saleId,
      lines: items
        .filter((i) => i.quoteId === row.id)
        .map((i) => ({
          productId: i.productId,
          sku: i.skuSnapshot,
          name: i.nameSnapshot,
          quantity: quantityOf(i.quantity),
          unitPrice: i.unitPrice,
          gross: i.gross,
          discount: i.discount,
          net: i.net,
          iva: i.iva,
          it: i.it,
        })),
    }));
  }

  return {
    async insert(input) {
      const [row] = await tx
        .insert(quote)
        .values({
          organizationId: input.organizationId,
          branchId: input.branchId,
          sellerUserId: input.sellerUserId,
          createdAt: input.createdAt,
          validUntil: input.validUntil,
          ivaRate: input.ivaRate,
          itRate: input.itRate,
          ...input.totals,
        })
        .returning();
      if (!row) throw new Error('La cotización no se insertó');
      await tx.insert(quoteItem).values(
        input.lines.map((line, index) => ({
          organizationId: input.organizationId,
          quoteId: row.id,
          lineNo: index + 1,
          productId: line.productId,
          skuSnapshot: line.sku,
          nameSnapshot: line.name,
          quantity: quantityText(line.quantity),
          unitPrice: line.unitPrice,
          gross: line.gross,
          discount: line.discount,
          net: line.net,
          iva: line.iva,
          it: line.it,
        })),
      );
      const [stored] = await load([row]);
      if (!stored) throw new Error('La cotización no se leyó');
      return stored;
    },

    async find(organizationId, id, options) {
      const query = tx
        .select()
        .from(quote)
        .where(and(eq(quote.organizationId, organizationId), eq(quote.id, id)));
      const rows = options?.lock ? await query.for('update') : await query;
      const [found] = await load(rows);
      return found ?? null;
    },

    async list(organizationId, branchId, page) {
      const rows = await tx
        .select()
        .from(quote)
        .where(
          and(
            eq(quote.organizationId, organizationId),
            eq(quote.branchId, branchId),
            page.beforeNumber === undefined ? undefined : lt(quote.number, page.beforeNumber),
          ),
        )
        .orderBy(desc(quote.number))
        .limit(page.limit);
      return load(rows);
    },

    async markConverted(organizationId, id, saleId) {
      await tx
        .update(quote)
        .set({ status: 'CONVERTED', saleId })
        .where(and(eq(quote.organizationId, organizationId), eq(quote.id, id)));
    },
  };
}

// --- Auditoría y nombres ------------------------------------------------------------------------

export function auditPort(tx: Transaction, context: SalesAuditContext): SalesAuditPort {
  return {
    record: (event) =>
      recordAuditEvent(
        tx,
        {
          action: event.action,
          entityType: event.entityType,
          entityId: event.entityId,
          after: event.after ?? null,
          reason: event.reason ?? null,
          approverUserId: event.approverUserId ?? null,
          branchId: event.branchId,
        },
        {
          organizationId: context.organizationId,
          actorUserId: context.actorUserId,
          requestId: context.requestId,
          ip: context.ip,
          userAgent: context.userAgent,
          branchId: context.branchId,
        },
      ),
  };
}

export function directoryPort(tx: Transaction): DirectoryPort {
  return {
    async namesForPrint(organizationId, branchId, userId) {
      const [org] = await tx
        .select({ name: organization.name })
        .from(organization)
        .where(eq(organization.id, organizationId));
      const [br] = await tx
        .select({ name: branch.name })
        .from(branch)
        .where(and(eq(branch.organizationId, organizationId), eq(branch.id, branchId)));
      const [user] = await tx
        .select({ name: appUser.fullName })
        .from(appUser)
        .where(and(eq(appUser.organizationId, organizationId), eq(appUser.id, userId)));
      return {
        organizationName: org?.name ?? '',
        branchName: br?.name ?? '',
        userName: user?.name ?? '',
      };
    },
  };
}

export function postgresPorts(
  tx: Transaction,
  context: SalesAuditContext,
  external: { catalog: CatalogPort; inventory: InventoryPort },
): SalesPorts {
  return {
    catalog: external.catalog,
    inventory: external.inventory,
    policies: policiesPort(tx),
    settings: settingsPort(tx),
    sales: salesRepository(tx),
    quotes: quotesRepository(tx),
    audit: auditPort(tx, context),
    directory: directoryPort(tx),
  };
}

@Injectable()
export class PostgresSalesUnitOfWork implements SalesUnitOfWork {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly stock: StockService,
    @Inject(SALES_CATALOG_FACTORY) private readonly catalog: CatalogFactory,
  ) {}

  run<T>(context: SalesAuditContext, work: (ports: SalesPorts) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) =>
      work(
        postgresPorts(tx, context, {
          catalog: this.catalog(tx),
          inventory: postgresInventory(tx, this.stock),
        }),
      ),
    );
  }
}
