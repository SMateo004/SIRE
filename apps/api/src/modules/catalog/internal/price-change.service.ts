import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type Database, product } from '@sisrep/db';
import { and, eq } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { readRuleValues } from '../../../infra/settings/index.js';
import { StockService } from '../../inventory/index.js';
import { type PriceRecord, PricingService } from '../../pricing/index.js';
import { MARGIN_LEVEL_TEXT, percent } from './margin-text.js';
import { MarginPreviewService, type MarginPreview } from '../../sales/index.js';

// Cambio de precio (F13) con el margen a la vista (auditoría de flujos admin, 2026-12-03). El costo
// es por sucursal y el precio es de la organización (SUPUESTO V-19), así que el precio se juzga en
// cada sucursal donde el producto ya tiene costo promedio, con la fórmula de la venta
// (MarginPreviewService). Bajo el mínimo en alguna sucursal no se bloquea: se pide confirmar y la
// confirmación queda en la auditoría (decisión del responsable, PLAN.md §1).

export interface BranchMargin extends MarginPreview {
  branchId: string;
  branchName: string;
  /** Costo promedio de la sucursal; solo lo ve quien tiene producto.ver_costo. */
  unitCost: string;
}

export interface PriceAssessment {
  /** Una por sucursal con costo; vacía si el producto todavía no tiene costo en ninguna. */
  branches: BranchMargin[];
  belowMinimum: boolean;
}

/** Un repuesto cuyo precio vigente queda bajo el mínimo con un costo nuevo (aviso en Compras). */
export interface CostMarginWarning {
  productId: string;
  /** Precio vigente. */
  price: string;
  margin: string;
  minMargin: string;
  level: NonNullable<MarginPreview['level']>;
}

export interface PriceChangeInput {
  organizationId: string;
  userId: string;
  productId: string;
  price: string;
  reason?: string | undefined;
  /** El usuario vio el aviso de margen y confirma igual. */
  confirmBelowMinimum: boolean;
  /** Para el mensaje del 422: con margen.ver dice las cifras. */
  canSeeMargin: boolean;
}

@Injectable()
export class PriceChangeService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly stock: StockService,
    private readonly margins: MarginPreviewService,
    private readonly pricing: PricingService,
  ) {}

  /**
   * El precio juzgado en cada sucursal que cuenta. Con `cost`, solo en esa sucursal y con ese costo
   * en lugar del promedio guardado (si la regla marginScope no la cuenta, no hay nada que juzgar).
   */
  async assess(
    organizationId: string,
    productId: string,
    price: string,
    cost?: { branchId: string; unitCost: string },
  ): Promise<PriceAssessment> {
    const [found] = await this.db
      .select({ categoryId: product.categoryId })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    if (!found) throw new NotFoundException();
    // Regla pricing.margin_scope: por defecto se juzga en cada sucursal con costo; el ADMIN puede
    // pedir que cuente solo la central (docs/decisiones-pendientes.md).
    const rules = await readRuleValues(this.db, organizationId);
    const all = await this.stock.activeBranches(organizationId);
    const branches = rules.marginScope === 'CENTRAL_ONLY' ? all.filter((b) => b.isCentral) : all;
    const rows = cost
      ? branches
          .filter((b) => b.id === cost.branchId)
          .map((b) => ({ branchId: b.id, branchName: b.name, averageCost: cost.unitCost }))
      : await this.stock.stockOfProducts(
          organizationId,
          [productId],
          branches.map((b) => b.id),
        );
    const judged: BranchMargin[] = [];
    for (const row of rows) {
      if (row.averageCost === null) continue;
      const preview = await this.margins.preview({
        organizationId,
        price,
        unitCost: row.averageCost,
        categoryId: found.categoryId,
        productId,
        draftMinMargin: null,
      });
      judged.push({
        ...preview,
        branchId: row.branchId,
        branchName: row.branchName,
        unitCost: row.averageCost,
      });
    }
    return { branches: judged, belowMinimum: judged.some((b) => b.belowMinimum) };
  }

  /**
   * Con el costo promedio que una compra deja en su sucursal, qué precios vigentes quedan bajo el
   * margen mínimo. El mismo juicio que al cambiar un precio (assess); sin precio no hay aviso.
   */
  async costWarnings(
    organizationId: string,
    branchId: string,
    averageCosts: ReadonlyMap<string, string>,
  ): Promise<CostMarginWarning[]> {
    const prices = await this.pricing.currentPrices(this.db, organizationId, [
      ...averageCosts.keys(),
    ]);
    const warnings: CostMarginWarning[] = [];
    for (const [productId, unitCost] of averageCosts) {
      const price = prices.get(productId);
      if (price === undefined) continue;
      const { branches } = await this.assess(organizationId, productId, price, {
        branchId,
        unitCost,
      });
      for (const b of branches) {
        if (!b.belowMinimum) continue;
        warnings.push({
          productId,
          price,
          margin: b.margin,
          minMargin: b.minMargin!,
          level: b.level!,
        });
      }
    }
    return warnings;
  }

  async setPrice(input: PriceChangeInput): Promise<{
    record: PriceRecord;
    assessment: PriceAssessment;
  }> {
    const assessment = await this.assess(input.organizationId, input.productId, input.price);
    if (assessment.belowMinimum && !input.confirmBelowMinimum) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'PRICE_BELOW_MINIMUM',
        input.canSeeMargin
          ? `Con el precio ${input.price} Bs el margen queda bajo el mínimo en ${assessment.branches
              .filter((b) => b.belowMinimum)
              .map(
                (b) =>
                  `${b.branchName} (${percent(b.margin)}, menor que ${MARGIN_LEVEL_TEXT[b.level!]} de ${percent(b.minMargin!)})`,
              )
              .join(', ')}. Confirma para aprobarlo igual, o súbelo.`
          : 'El precio queda por debajo del margen mínimo en alguna sucursal. Confirma para aprobarlo igual, o pide que lo revise quien ve los márgenes.',
      );
    }
    const record = await this.pricing.setPrice({
      organizationId: input.organizationId,
      userId: input.userId,
      productId: input.productId,
      price: input.price,
      reason: input.reason,
      assessment: {
        belowMinimum: assessment.belowMinimum,
        belowMinimumBranchIds: assessment.branches
          .filter((b) => b.belowMinimum)
          .map((b) => b.branchId),
      },
    });
    return { record, assessment };
  }
}
