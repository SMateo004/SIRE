import { PERMISSIONS, type PermissionKey } from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { PublicHttpError, requestContext } from '../../../infra/http/index.js';
import type { PermissionService } from '../../access/index.js';
import { SaleRuleError } from './domain/index.js';
import type { QuoteRecord, SalesActor } from './ports.js';
import type { SaleDetail } from './sales.service.js';

const BRANCH_SCOPED = new Set<PermissionKey>(
  PERMISSIONS.filter((p) => p.scope === 'BRANCH').map((p) => p.key),
);

// Actor de la petición: el usuario de la sesión, en su sucursal activa (FLUJOS F7: "mi sucursal").
export function actorOf(request: FastifyRequest, permissions: PermissionService): SalesActor {
  const auth = request.auth;
  if (!auth) throw new PublicHttpError(401, 'UNAUTHORIZED', 'No autenticado');
  if (!auth.branchId) {
    throw toHttpError(
      new SaleRuleError('ACTIVE_BRANCH_REQUIRED', 'Elija una sucursal activa antes de vender.'),
    );
  }
  const activeBranch = auth.branchId;
  return {
    organizationId: auth.account.organizationId,
    userId: auth.account.id,
    branchId: activeBranch,
    requestId: requestContext.current()?.requestId ?? null,
    ip: request.ip || null,
    userAgent: request.headers['user-agent'] ?? null,
    can: (key, branchId) =>
      permissions.has(
        auth.account,
        key,
        BRANCH_SCOPED.has(key) ? (branchId ?? activeBranch) : null,
      ),
  };
}

export function toHttpError(error: unknown): unknown {
  return error instanceof SaleRuleError
    ? new PublicHttpError(error.status, error.code, error.message)
    : error;
}

export async function mapRuleErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toHttpError(error);
  }
}

export function saleView(detail: SaleDetail) {
  const { sale, returns } = detail;
  return {
    id: sale.id,
    number: sale.number,
    status: sale.status,
    branchId: sale.branchId,
    sellerUserId: sale.sellerUserId,
    sessionUserId: sale.sessionUserId,
    createdAt: sale.createdAt.toISOString(),
    physicalInvoiceNumber: sale.physicalInvoiceNumber,
    quoteId: sale.quoteId,
    totals: sale.totals,
    payment: sale.payment,
    belowMinimum: sale.belowMinimum,
    authorization: sale.authorization,
    voided: sale.voided
      ? {
          reason: sale.voided.reason,
          byUserId: sale.voided.byUserId,
          at: sale.voided.at.toISOString(),
        }
      : null,
    lines: sale.lines.map((line) => ({
      id: line.id,
      productId: line.productId,
      sku: line.sku,
      name: line.name,
      quantity: line.quantity,
      locationId: line.locationId,
      unitPrice: line.unitPrice,
      gross: line.gross,
      discount: line.discount,
      net: line.net,
      ivaRate: line.ivaRate,
      itRate: line.itRate,
      iva: line.iva,
      it: line.it,
      belowMinimum: line.belowMinimum,
      unitCost: line.unitCost,
      cost: line.cost,
      margin: line.margin,
      minMargin: line.minMargin,
      minMarginLevel: line.minMarginLevel,
    })),
    returns: returns.map((ret) => ({
      id: ret.id,
      branchId: ret.branchId,
      locationId: ret.locationId,
      reason: ret.reason,
      userId: ret.userId,
      createdAt: ret.createdAt.toISOString(),
      refundTotal: ret.refundTotal,
      refundMethod: ret.refundMethod,
      items: ret.items,
    })),
  };
}

export function quoteView(quote: QuoteRecord) {
  return {
    id: quote.id,
    number: quote.number,
    status: quote.status,
    branchId: quote.branchId,
    sellerUserId: quote.sellerUserId,
    createdAt: quote.createdAt.toISOString(),
    validUntil: quote.validUntil.toISOString(),
    ivaRate: quote.ivaRate,
    itRate: quote.itRate,
    totals: quote.totals,
    lines: quote.lines,
    saleId: quote.saleId,
  };
}
