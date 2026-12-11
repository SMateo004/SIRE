import { Inject, Injectable } from '@nestjs/common';
import { type Database, stockMovement } from '@sisrep/db';
import { and, eq } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { StockService } from '../../inventory/index.js';
import { PricingService } from '../../pricing/index.js';
import {
  type Actor,
  type CreateProductInput,
  type ProductRecord,
  ProductsService,
  translate,
} from './products.service.js';

export interface InitialStockLine {
  branchId: string;
  quantity: string;
  unitCost: string;
}

export interface ProductSetupInput extends CreateProductInput {
  /** Precio de venta aprobado; sin él, el producto queda en PRICE_PENDING. */
  price?: string | undefined;
  /** Stock inicial por sucursal, con costo (CLAUDE.md §3: no se carga stock sin costo). */
  initialStock?: readonly InitialStockLine[] | undefined;
}

export interface ProductSetupResult {
  product: ProductRecord;
  price: string | null;
  initialStock: { branchId: string; quantity: string; location: string }[];
}

/** Motivos fijos del kardex y del historial de precios en el alta (el motivo es obligatorio). */
export const SETUP_STOCK_REASON = 'Stock inicial en el alta del producto';
export const SETUP_PRICE_REASON = 'Precio aprobado en el alta del producto';

/**
 * Alta en un paso (docs/informes/flujos.md §3): el producto, su precio aprobado y la entrada de
 * stock inicial en el kardex van en UNA transacción. Si una parte falla (SKU repetido, ubicación que
 * falta, cantidad inválida…), no queda nada: ni producto, ni precio, ni movimiento. Los permisos de
 * cada parte los revisa el controlador antes de abrir la transacción.
 */
@Injectable()
export class ProductSetupService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly products: ProductsService,
    private readonly pricing: PricingService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: Actor & { userId: string },
    input: ProductSetupInput,
  ): Promise<ProductSetupResult> {
    const { price, initialStock = [], ...productInput } = input;
    try {
      return await this.db.transaction(async (tx) => {
        const created = await this.products.createIn(tx, actor, productInput);
        if (price !== undefined) {
          await this.pricing.setPriceIn(tx, {
            organizationId: actor.organizationId,
            userId: actor.userId,
            productId: created.id,
            price,
            reason: SETUP_PRICE_REASON,
          });
        }
        const placed = new Map(
          (productInput.locations ?? []).map((l) => [l.branchId, l.location] as const),
        );
        const stocked: ProductSetupResult['initialStock'] = [];
        for (const line of initialStock) {
          // Sin ubicación en la sucursal, recordInitialStock responde LOCATION_REQUIRED (422).
          const location = placed.get(line.branchId) ?? '';
          await this.stock.recordInitialStock(tx, {
            organizationId: actor.organizationId,
            branchId: line.branchId,
            userId: actor.userId,
            reason: SETUP_STOCK_REASON,
            referenceType: 'product',
            referenceId: created.id,
            items: [
              {
                productId: created.id,
                quantity: line.quantity,
                unitCost: line.unitCost,
                location,
              },
            ],
          });
          const product = await this.products.getIn(tx, actor.organizationId, created.id);
          const code =
            product.locations.find((l) => l.branchId === line.branchId)?.location ?? location;
          const [movement] = await tx
            .select({ id: stockMovement.id })
            .from(stockMovement)
            .where(
              and(
                eq(stockMovement.productId, created.id),
                eq(stockMovement.branchId, line.branchId),
                eq(stockMovement.type, 'INITIAL_STOCK'),
              ),
            );
          await this.audit.record(tx, {
            action: 'stock.initial_recorded',
            entityType: 'stock_movement',
            entityId: movement!.id,
            after: {
              type: 'INITIAL_STOCK',
              productId: created.id,
              branchId: line.branchId,
              quantity: line.quantity,
              location: code,
            },
            reason: SETUP_STOCK_REASON,
            branchId: line.branchId,
          });
          stocked.push({ branchId: line.branchId, quantity: line.quantity, location: code });
        }
        const product =
          price === undefined
            ? created
            : await this.products.getIn(tx, actor.organizationId, created.id);
        return { product, price: price ?? null, initialStock: stocked };
      });
    } catch (error) {
      throw translate(error);
    }
  }
}
