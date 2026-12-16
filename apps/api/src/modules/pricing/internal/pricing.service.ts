import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type Database, priceHistory, product, type Transaction } from '@sisrep/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';

// F13: precio aprobado del producto (ADR-017). El historial es de solo inserción: el precio vigente
// es la última fila. Fijar un precio vuelve vendible al producto (PRICE_PENDING → SELLABLE).
//
// [SUPUESTO V-19] El precio se fija producto por producto. El lote de aprobación de F13
// (price_batch, precios sugeridos) queda para después: se puede agregar sin cambiar esta tabla.

export interface PriceRecord {
  productId: string;
  price: string;
  priceStatus: 'PRICE_PENDING' | 'SELLABLE';
  approvedByUserId: string;
  reason: string | null;
  createdAt: Date;
}

export interface SetPriceInput {
  organizationId: string;
  userId: string;
  productId: string;
  price: string;
  reason?: string | undefined;
  /**
   * El precio ya juzgado por quien llama (el cambio de precio, en catálogo): si quedó bajo el mínimo
   * y en qué sucursales. Va a la auditoría sin costos ni márgenes (ADR-007).
   */
  assessment?: PriceAssessmentAudit | undefined;
}

export interface PriceAssessmentAudit {
  belowMinimum: boolean;
  /** Sucursales donde el precio quedó bajo el mínimo. Sin cifras: con el margen se despeja el costo. */
  belowMinimumBranchIds: string[];
}

@Injectable()
export class PricingService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  setPrice(input: SetPriceInput): Promise<PriceRecord> {
    return this.db.transaction((tx) => this.setPriceIn(tx, input));
  }

  /**
   * Fija el precio dentro de la transacción de quien llama (el alta en un paso crea el producto,
   * el precio y el stock inicial juntos): si algo falla después, el precio tampoco queda.
   */
  async setPriceIn(tx: Transaction, input: SetPriceInput): Promise<PriceRecord> {
    // Cerrojo del producto: dos cambios de precio a la vez quedan uno después del otro, y el
    // "precio anterior" de la auditoría es el que de verdad estaba vigente.
    const [found] = await tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, input.productId), eq(product.organizationId, input.organizationId)))
      .for('update');
    if (!found) throw new NotFoundException();
    const previous = await this.currentPrices(tx, input.organizationId, [input.productId]);
    const reason = input.reason?.trim() ? input.reason.trim() : null;
    const [row] = await tx
      .insert(priceHistory)
      .values({
        organizationId: input.organizationId,
        productId: input.productId,
        price: input.price,
        reason,
        approvedByUserId: input.userId,
      })
      .returning();
    await tx
      .update(product)
      .set({ priceStatus: 'SELLABLE' })
      .where(eq(product.id, input.productId));
    await this.audit.record(tx, {
      action: 'price.changed',
      entityType: 'product_price',
      entityId: input.productId,
      before: { productId: input.productId, price: previous.get(input.productId) ?? null },
      after: {
        productId: input.productId,
        price: row!.price,
        priceStatus: 'SELLABLE',
        ...(input.assessment && {
          belowMinimum: input.assessment.belowMinimum,
          belowMinimumBranchIds: input.assessment.belowMinimumBranchIds,
        }),
      },
      reason,
    });
    return {
      productId: input.productId,
      price: row!.price,
      priceStatus: 'SELLABLE',
      approvedByUserId: row!.approvedByUserId,
      reason: row!.reason,
      createdAt: row!.createdAt,
    };
  }

  async history(
    organizationId: string,
    productId: string,
  ): Promise<{ current: PriceRecord | null; history: PriceRecord[] }> {
    const [found] = await this.db
      .select({ priceStatus: product.priceStatus })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    if (!found) throw new NotFoundException();
    const rows = await this.db
      .select()
      .from(priceHistory)
      .where(
        and(eq(priceHistory.organizationId, organizationId), eq(priceHistory.productId, productId)),
      )
      .orderBy(desc(priceHistory.createdAt), desc(priceHistory.id))
      .limit(200);
    const history = rows.map((row): PriceRecord => ({
      productId: row.productId,
      price: row.price,
      priceStatus: found.priceStatus,
      approvedByUserId: row.approvedByUserId,
      reason: row.reason,
      createdAt: row.createdAt,
    }));
    return { current: history[0] ?? null, history };
  }

  /** Precio vigente de cada producto (la última fila del historial), dentro de la transacción dada. */
  async currentPrices(
    tx: Transaction | Database,
    organizationId: string,
    productIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (productIds.length === 0) return new Map();
    const rows = await tx
      .selectDistinctOn([priceHistory.productId], {
        productId: priceHistory.productId,
        price: priceHistory.price,
      })
      .from(priceHistory)
      .where(
        and(
          eq(priceHistory.organizationId, organizationId),
          inArray(priceHistory.productId, [...productIds]),
        ),
      )
      .orderBy(priceHistory.productId, desc(priceHistory.createdAt), desc(priceHistory.id));
    return new Map(rows.map((row) => [row.productId, row.price]));
  }
}
