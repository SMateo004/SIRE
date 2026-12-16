import {
  location,
  product,
  productBranch,
  productCost,
  stockMovement,
  type Transaction,
} from '@sisrep/db';
import { formatDecimal, UNIT_COST_DECIMALS } from '@sisrep/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { StockService } from '../../../inventory/index.js';
import type { PricingService } from '../../../pricing/index.js';
import { SaleRuleError, type SaleProduct } from '../domain/index.js';
import type { CatalogPort, InventoryPort } from '../ports.js';

// Ventas sobre el kardex del módulo de inventario (StockService, HITO "Inventario y compras"). Ventas
// no escribe saldos ni costos: pide movimientos y StockService los valida dentro de la misma
// transacción.

const SALE_REFERENCE = 'sale';
const SALE_RETURN_REFERENCE = 'sale_return';

// Factoría por transacción: los tests de integración la reemplazan para poner precios (F13 no existe).
export type CatalogFactory = (tx: Transaction) => CatalogPort;
export const SALES_CATALOG_FACTORY = Symbol('SALES_CATALOG_FACTORY');

/**
 * Productos reales de la organización, sin precio. Lo usa pricedCatalog, que le suma el precio
 * aprobado vigente; un producto sin precio aprobado sigue sin venderse (409 PRODUCT_NOT_SELLABLE).
 */
export const postgresCatalog: CatalogFactory = (tx) => ({
  async productsForSale(organizationId, productIds) {
    if (productIds.length === 0) return [];
    const rows = await tx
      .select({
        id: product.id,
        sku: product.sku,
        name: product.name,
        categoryId: product.categoryId,
        status: product.status,
        priceStatus: product.priceStatus,
      })
      .from(product)
      .where(and(eq(product.organizationId, organizationId), inArray(product.id, [...productIds])));
    return rows.map((row): SaleProduct => ({ ...row, price: null }));
  },
});

/** Catálogo con el precio aprobado vigente (F13), leído por el servicio del módulo de precios. */
export function pricedCatalog(pricing: PricingService): CatalogFactory {
  return (tx) => ({
    async productsForSale(organizationId, productIds) {
      const products = await postgresCatalog(tx).productsForSale(organizationId, productIds);
      const prices = await pricing.currentPrices(
        tx,
        organizationId,
        products.map((p) => p.id),
      );
      return products.map((p) => ({ ...p, price: prices.get(p.id) ?? null }));
    },
  });
}

export function postgresInventory(tx: Transaction, stock: StockService): InventoryPort {
  return {
    async stockForSale(organizationId, branchId, productIds) {
      const lines = [];
      // En orden fijo, para que dos ventas con los mismos productos no se bloqueen en cruz.
      for (const productId of [...productIds].sort()) {
        // El mismo cerrojo que StockService.recordMovement: dos ventas del mismo producto en la
        // sucursal se valoran y descuentan de a una (la segunda ve el saldo que dejó la primera).
        await tx
          .insert(productCost)
          .values({ organizationId, productId, branchId })
          .onConflictDoNothing();
        const [cost] = await tx
          .select({ averageCost: productCost.averageCost })
          .from(productCost)
          .where(and(eq(productCost.productId, productId), eq(productCost.branchId, branchId)))
          .for('update');
        const [place] = await tx
          .select({ locationId: productBranch.locationId })
          .from(productBranch)
          .where(and(eq(productBranch.productId, productId), eq(productBranch.branchId, branchId)));
        const available = await stock.stockOf(tx, organizationId, productId, branchId);
        lines.push({
          productId,
          locationId: place?.locationId ?? null,
          // Unidades enteras en el piloto (V-10); el kardex guarda numeric(14,3).
          available: Number(available),
          unitCost: cost?.averageCost ? formatDecimal(cost.averageCost, UNIT_COST_DECIMALS) : null,
        });
      }
      return lines;
    },

    async locationOf(organizationId, branchId, productId) {
      const [place] = await tx
        .select({ locationId: productBranch.locationId })
        .from(productBranch)
        .where(
          and(
            eq(productBranch.organizationId, organizationId),
            eq(productBranch.productId, productId),
            eq(productBranch.branchId, branchId),
          ),
        );
      return place?.locationId ?? null;
    },

    async record(organizationId, branchId, movements, reference) {
      // Anular y devolver toman todos sus cerrojos de costo antes del primer movimiento y en orden de
      // producto, igual que stockForSale; en una venta ya los tiene y volver a tomarlos no espera (H1).
      await stock.lockProducts(
        tx,
        organizationId,
        branchId,
        movements.map((movement) => movement.productId),
      );
      for (const movement of movements) {
        switch (movement.type) {
          case 'SALE':
            await stock.recordMovement(tx, {
              organizationId,
              branchId,
              productId: movement.productId,
              type: 'SALE_EXIT',
              quantity: String(-movement.quantity),
              reason: reference.reason,
              referenceType: SALE_REFERENCE,
              referenceId: reference.documentId,
              userId: reference.userId,
            });
            break;
          case 'SALE_VOID': {
            // Anula cada salida de la venta con su inverso (CANCELLATION), al mismo costo.
            const exits = await tx
              .select({ id: stockMovement.id })
              .from(stockMovement)
              .where(
                and(
                  eq(stockMovement.organizationId, organizationId),
                  eq(stockMovement.referenceType, SALE_REFERENCE),
                  eq(stockMovement.referenceId, reference.documentId),
                  eq(stockMovement.productId, movement.productId),
                  eq(stockMovement.type, 'SALE_EXIT'),
                  isNull(stockMovement.reversesMovementId),
                ),
              )
              .orderBy(asc(stockMovement.createdAt));
            if (exits.length === 0) {
              throw new Error(`La venta ${reference.documentId} no tiene salida de kardex`);
            }
            for (const exit of exits) {
              await stock.cancelMovement(
                tx,
                organizationId,
                exit.id,
                reference.reason,
                reference.userId,
              );
            }
            break;
          }
          case 'SALE_RETURN': {
            // La ubicación llega por id; StockService la recibe por código y la valida (ADR-016).
            const [place] = await tx
              .select({ code: location.code })
              .from(location)
              .where(
                and(
                  eq(location.id, movement.locationId),
                  eq(location.branchId, branchId),
                  eq(location.kind, 'ZONE'),
                ),
              );
            if (!place) {
              throw new SaleRuleError(
                'RETURN_LOCATION_MISMATCH',
                'La ubicación indicada no existe en esa sucursal.',
              );
            }
            await stock.recordMovement(tx, {
              organizationId,
              branchId,
              productId: movement.productId,
              type: 'RETURN',
              quantity: String(movement.quantity),
              unitCost: movement.unitCost,
              location: place.code,
              reason: reference.reason,
              referenceType: SALE_RETURN_REFERENCE,
              referenceId: reference.documentId,
              userId: reference.userId,
            });
            break;
          }
        }
      }
    },
  };
}
