import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type Database, location } from '@sisrep/db';
import { and, eq } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { normalizeLocation } from '../../inventory/index.js';
import { MarginPreviewService, type PriceQuote } from '../../sales/index.js';
import { ProductSetupService, type ProductSetupResult } from './product-setup.service.js';
import type { Actor, ProductCodeInput } from './products.service.js';
import { belowMinMarginError } from './margin-text.js';
import { type SetupCost, type SetupCostInput, setupUnitCost } from './setup-cost.js';

export interface GuidedQuoteInput extends SetupCostInput {
  categoryId: string | null;
  /** Margen mínimo propio escrito en el alta (fracción); null si no tiene. */
  minMargin: string | null;
  /** Uno de los dos: el precio escrito o el margen objetivo. */
  price?: string | undefined;
  targetMargin?: string | undefined;
}

export interface GuidedQuote extends PriceQuote {
  cost: SetupCost;
}

export interface GuidedSetupInput extends SetupCostInput {
  sku?: string | undefined;
  name: string;
  brandId?: string | null | undefined;
  categoryId?: string | null | undefined;
  codes?: readonly ProductCodeInput[] | undefined;
  minMargin?: string | null | undefined;
  attributes?: Readonly<Record<string, unknown>> | undefined;
  branchId: string;
  location: string;
  /** Crear la zona si no está en la lista (marca explícita de la pantalla, no texto libre). */
  newZone?: boolean | undefined;
  price: string;
}

/**
 * Alta guiada (docs/informes/alta-producto.md): una sucursal, una zona ya existente, la cantidad
 * inicial con su costo de compra y los costos de ingreso, y el precio final. El costo unitario sale
 * del prorrateo de las compras (setup-cost.ts) y el margen, de la fórmula de la venta
 * (MarginPreviewService). La API exige lo mismo que la pantalla: sin un precio que respete el
 * margen mínimo, o con una zona que no está en la lista de la sucursal, no se crea nada.
 */
@Injectable()
export class GuidedSetupService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly setup: ProductSetupService,
    private readonly margins: MarginPreviewService,
  ) {}

  async quote(organizationId: string, input: GuidedQuoteInput): Promise<GuidedQuote> {
    const cost = setupUnitCost(input);
    const priced = await this.margins.quote({
      organizationId,
      unitCost: cost.unitCost,
      categoryId: input.categoryId,
      draftMinMargin: input.minMargin,
      price: input.price,
      targetMargin: input.targetMargin,
    });
    return { ...priced, cost };
  }

  /** `canSeeMargin`: margen.ver. Sin él, el rechazo por margen no dice cifras ni nivel. */
  async create(
    actor: Actor & { userId: string; canSeeMargin: boolean },
    input: GuidedSetupInput,
  ): Promise<ProductSetupResult & { quote: GuidedQuote }> {
    const quote = await this.quote(actor.organizationId, {
      ...input,
      categoryId: input.categoryId ?? null,
      minMargin: input.minMargin ?? null,
      price: input.price,
    });
    if (quote.belowMinimum && quote.minMargin && quote.level) {
      throw belowMinMarginError(
        input.price,
        { margin: quote.margin, minMargin: quote.minMargin, level: quote.level },
        actor.canSeeMargin,
      );
    }
    if (!input.newZone) {
      await this.requireZone(actor.organizationId, input.branchId, input.location);
    }
    return {
      ...(await this.setup.create(actor, {
        ...(input.sku !== undefined ? { sku: input.sku } : {}),
        name: input.name,
        brandId: input.brandId,
        categoryId: input.categoryId,
        codes: input.codes,
        ...(input.attributes ? { attributes: input.attributes } : {}),
        minMargin: input.minMargin,
        locations: [{ branchId: input.branchId, location: input.location }],
        price: input.price,
        initialStock: [
          {
            branchId: input.branchId,
            quantity: input.quantity,
            // El costo real va al kardex. El desglose (compra, flete, aduana, otros) no va a la
            // auditoría: su lista permitida excluye costos (allowlists.ts, ADR-007).
            unitCost: quote.cost.unitCost,
          },
        ],
      })),
      quote,
    };
  }

  /**
   * La zona se elige de la lista de la sucursal (GET /stock/ubicaciones). Sin la marca newZone no se
   * crea ninguna: un error de tipeo no deja una zona suelta.
   */
  private async requireZone(organizationId: string, branchId: string, text: string) {
    const [zone] = await this.db
      .select({ id: location.id })
      .from(location)
      .where(
        and(
          eq(location.organizationId, organizationId),
          eq(location.branchId, branchId),
          eq(location.kind, 'ZONE'),
          eq(location.code, normalizeLocation(text)),
        ),
      );
    if (!zone) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'LOCATION_NOT_LISTED',
        'Elige la ubicación de la lista de zonas de la sucursal.',
      );
    }
  }
}
