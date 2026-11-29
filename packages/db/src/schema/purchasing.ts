import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { product } from './catalog.js';
import { createdAt, id } from './columns.js';
import { appUser } from './identity.js';
import { location, stockMovement } from './inventory.js';
import { branch, organization } from './tenancy.js';

// Compras (HITO "Inventario y compras"). Todo en BOB (decisión 25). La compra del piloto nace
// confirmada: no hay borrador [SUPUESTO del responsable, 2026-11-17]. Los importes van con 2
// decimales y los costos unitarios con 4, en columnas de ADR-004.

export const purchaseStatus = pgEnum('purchase_status', ['DRAFT', 'CONFIRMED', 'VOIDED']);
export const extraCostKind = pgEnum('extra_cost_kind', ['FREIGHT', 'CUSTOMS', 'OTHER']);
export const extraCostAllocation = pgEnum('extra_cost_allocation', ['BY_VALUE', 'BY_UNIT']);

export const purchase = pgTable(
  'purchase',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid().notNull(),
    status: purchaseStatus().notNull().default('CONFIRMED'),
    // Sin tabla de proveedores todavía (proveedor.gestionar llega después): texto libre.
    supplierName: text(),
    supplierDocument: text(),
    notes: text(),
    createdBy: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique('purchase_org_id_uq').on(t.organizationId, t.id),
    unique('purchase_org_id_branch_uq').on(t.organizationId, t.id, t.branchId),
    foreignKey({
      name: 'purchase_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branch.organizationId, branch.id],
    }),
  ],
);

export const purchaseItem = pgTable(
  'purchase_item',
  {
    id: id(),
    organizationId: uuid().notNull(),
    purchaseId: uuid().notNull(),
    lineNumber: smallint().notNull(),
    productId: uuid().notNull(),
    branchId: uuid().notNull(),
    locationId: uuid().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    // Costo de compra por unidad, con 4 decimales.
    unitCost: numeric({ precision: 18, scale: 6 }).notNull(),
    // Parte de los costos adicionales que le tocó a la línea, al centavo.
    allocatedExtra: numeric({ precision: 14, scale: 2 }).notNull(),
    // (cantidad × costo + prorrateo) / cantidad, con 4 decimales.
    realUnitCost: numeric({ precision: 18, scale: 6 }).notNull(),
    movementId: uuid().notNull(),
  },
  (t) => [
    unique('purchase_item_line_uq').on(t.purchaseId, t.lineNumber),
    unique('purchase_item_movement_uq').on(t.movementId),
    check('purchase_item_quantity_positive', sql`${t.quantity} > 0`),
    check('purchase_item_unit_cost_not_negative', sql`${t.unitCost} >= 0`),
    check('purchase_item_allocated_not_negative', sql`${t.allocatedExtra} >= 0`),
    // El ítem es de la sucursal de su compra.
    foreignKey({
      name: 'purchase_item_purchase_fk',
      columns: [t.organizationId, t.purchaseId, t.branchId],
      foreignColumns: [purchase.organizationId, purchase.id, purchase.branchId],
    }),
    foreignKey({
      name: 'purchase_item_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'purchase_item_location_fk',
      columns: [t.organizationId, t.branchId, t.locationId],
      foreignColumns: [location.organizationId, location.branchId, location.id],
    }),
    // Y su movimiento es del mismo producto y sucursal.
    foreignKey({
      name: 'purchase_item_movement_fk',
      columns: [t.organizationId, t.movementId, t.productId, t.branchId],
      foreignColumns: [
        stockMovement.organizationId,
        stockMovement.id,
        stockMovement.productId,
        stockMovement.branchId,
      ],
    }),
  ],
);

export const purchaseExtraCost = pgTable(
  'purchase_extra_cost',
  {
    id: id(),
    organizationId: uuid().notNull(),
    purchaseId: uuid().notNull(),
    kind: extraCostKind().notNull(),
    description: text(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    allocation: extraCostAllocation().notNull(),
  },
  (t) => [
    check('purchase_extra_cost_amount_positive', sql`${t.amount} > 0`),
    foreignKey({
      name: 'purchase_extra_cost_purchase_fk',
      columns: [t.organizationId, t.purchaseId],
      foreignColumns: [purchase.organizationId, purchase.id],
    }),
  ],
);
