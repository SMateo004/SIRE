import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { product } from './catalog.js';
import { createdAt, id, updatedAt } from './columns.js';
import { appUser } from './identity.js';
import { branch, organization } from './tenancy.js';

// Inventario (HITO "Inventario y compras"; nombres físicos en docs/equivalencias-tablas.md).
// Stock = suma de movimientos (CLAUDE.md §3). stock_movement es inmutable y stock_balance lo mantiene
// un trigger de la migración 0014: la aplicación no puede escribir saldos (no tiene el privilegio).
// Las referencias son compuestas (organization_id, …), como en el catálogo.

export const stockMovementType = pgEnum('stock_movement_type', [
  'PURCHASE_ENTRY',
  'SALE_EXIT',
  'ADJUSTMENT',
  'RETURN',
  'CANCELLATION',
  // Stock inicial del importador (conceptual INVENTARIO_INICIAL, migración 0021): entrada con costo.
  'INITIAL_STOCK',
  // Reubicación (D-07, migración 0029): sale de la zona vieja y entra en la nueva, en pares, al costo
  // promedio vigente. No cambia el saldo de la sucursal ni el promedio.
  'RELOCATION',
  // Transferencias entre sucursales (migración 0030): salida del origen, entrada y salida de la
  // ubicación EN_TRÁNSITO del destino, y entrada en la zona del destino.
  'TRANSFER_OUT',
  'TRANSIT_IN',
  'TRANSIT_OUT',
  'TRANSFER_IN',
]);

// ADR-016: cada sucursal tendrá una ubicación virtual IN_TRANSIT cuando lleguen las transferencias.
export const locationKind = pgEnum('location_kind', ['ZONE', 'IN_TRANSIT']);

// Conceptual: ubicación. El código es texto plano (Q-7 [SUPUESTO]): la jerarquía de R-4 queda para
// la etapa 2. Muchos productos pueden compartir una ubicación.
export const location = pgTable(
  'location',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid().notNull(),
    code: text().notNull(),
    kind: locationKind().notNull().default('ZONE'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('location_org_id_uq').on(t.organizationId, t.id),
    unique('location_org_branch_id_uq').on(t.organizationId, t.branchId, t.id),
    unique('location_branch_code_uq').on(t.branchId, t.code),
    // Una sola ubicación EN_TRÁNSITO por sucursal (ADR-016, migración 0030).
    uniqueIndex('location_one_in_transit_uq')
      .on(t.branchId)
      .where(sql`${t.kind} = 'IN_TRANSIT'`),
    check('location_code_not_blank', sql`btrim(${t.code}) <> ''`),
    // El nombre de la ubicación EN_TRÁNSITO va en minúsculas: ninguna zona puede llamarse así, porque
    // el código de una zona siempre se normaliza a mayúsculas (migración 0030).
    check(
      'location_transit_code',
      sql`(${t.kind}::text = 'IN_TRANSIT') = (${t.code} = 'en tránsito')`,
    ),
    foreignKey({
      name: 'location_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branch.organizationId, branch.id],
    }),
  ],
);

// Conceptual: producto_sucursal. Una sola ubicación por producto y sucursal (D-07, ADR-016). La FK
// compuesta con branch_id impide apuntar a una ubicación de otra sucursal.
export const productBranch = pgTable(
  'product_branch',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid().notNull(),
    branchId: uuid().notNull(),
    locationId: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('product_branch_product_branch_uq').on(t.productId, t.branchId),
    foreignKey({
      name: 'product_branch_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'product_branch_location_fk',
      columns: [t.organizationId, t.branchId, t.locationId],
      foreignColumns: [location.organizationId, location.branchId, location.id],
    }),
  ],
);

// Conceptual: movimiento_inventario. Inmutable: sin UPDATE ni DELETE (migración 0014). La cantidad
// lleva signo: entra en positivo y sale en negativo. unit_cost es el costo con que se valoró el
// movimiento (el de la compra en una entrada, el promedio vigente en una salida).
export const stockMovement = pgTable(
  'stock_movement',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    branchId: uuid().notNull(),
    productId: uuid().notNull(),
    locationId: uuid().notNull(),
    type: stockMovementType().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    unitCost: numeric({ precision: 18, scale: 6 }).notNull(),
    reason: text().notNull(),
    referenceType: text(),
    referenceId: uuid(),
    reversesMovementId: uuid(),
    userId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique('stock_movement_org_id_uq').on(t.organizationId, t.id),
    unique('stock_movement_reverses_uq').on(t.reversesMovementId),
    // Para que el historial de costo y los ítems de compra apunten a un movimiento de su mismo
    // producto y sucursal.
    unique('stock_movement_org_id_product_branch_uq').on(
      t.organizationId,
      t.id,
      t.productId,
      t.branchId,
    ),
    index('stock_movement_product_branch_idx').on(t.productId, t.branchId, t.createdAt),
    foreignKey({
      name: 'stock_movement_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'stock_movement_location_fk',
      columns: [t.organizationId, t.branchId, t.locationId],
      foreignColumns: [location.organizationId, location.branchId, location.id],
    }),
    foreignKey({
      name: 'stock_movement_reverses_fk',
      columns: [t.organizationId, t.reversesMovementId],
      foreignColumns: [t.organizationId, t.id],
    }),
    check('stock_movement_reason_not_blank', sql`btrim(${t.reason}) <> ''`),
    check('stock_movement_unit_cost_not_negative', sql`${t.unitCost} >= 0`),
    // El signo depende del tipo; la anulación invierte el movimiento al que apunta.
    check(
      'stock_movement_sign_by_type',
      // Como texto: 'INITIAL_STOCK' entra al enum en la misma migración (0021) que esta regla.
      sql`case ${t.type}::text
        when 'PURCHASE_ENTRY' then ${t.quantity} > 0
        when 'RETURN' then ${t.quantity} > 0
        when 'INITIAL_STOCK' then ${t.quantity} > 0
        when 'SALE_EXIT' then ${t.quantity} < 0
        when 'TRANSFER_OUT' then ${t.quantity} < 0
        when 'TRANSIT_OUT' then ${t.quantity} < 0
        when 'TRANSIT_IN' then ${t.quantity} > 0
        when 'TRANSFER_IN' then ${t.quantity} > 0
        else ${t.quantity} <> 0 end`,
    ),
    check(
      'stock_movement_reverses_only_cancellation',
      sql`(${t.type} = 'CANCELLATION') = (${t.reversesMovementId} is not null)`,
    ),
  ],
);

// Conceptual: stock_saldo. Derivado del kardex: lo escribe solo el trigger stock_movement_apply. La
// restricción de no negativo es la última barrera contra dos salidas del mismo último ítem.
export const stockBalance = pgTable(
  'stock_balance',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid().notNull(),
    branchId: uuid().notNull(),
    locationId: uuid().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'stock_balance_pk', columns: [t.productId, t.branchId, t.locationId] }),
    check('stock_balance_not_negative', sql`${t.quantity} >= 0`),
    foreignKey({
      name: 'stock_balance_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'stock_balance_location_fk',
      columns: [t.organizationId, t.branchId, t.locationId],
      foreignColumns: [location.organizationId, location.branchId, location.id],
    }),
  ],
);

// Conceptual: costo vigente. Costo promedio ponderado por producto y sucursal (decisión 8). La fila
// también es el cerrojo de los movimientos del producto en la sucursal (SELECT … FOR UPDATE).
export const productCost = pgTable(
  'product_cost',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid().notNull(),
    branchId: uuid().notNull(),
    // Nulo mientras el producto no tuvo ninguna entrada con costo en la sucursal.
    averageCost: numeric({ precision: 18, scale: 6 }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'product_cost_pk', columns: [t.productId, t.branchId] }),
    check('product_cost_not_negative', sql`${t.averageCost} >= 0`),
    foreignKey({
      name: 'product_cost_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'product_cost_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branch.organizationId, branch.id],
    }),
  ],
);

// Conceptual: historial de costo. Una fila por cada cambio del promedio. Inmutable.
export const costHistory = pgTable(
  'cost_history',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid().notNull(),
    branchId: uuid().notNull(),
    movementId: uuid().notNull(),
    previousAverage: numeric({ precision: 18, scale: 6 }),
    newAverage: numeric({ precision: 18, scale: 6 }).notNull(),
    quantityIn: numeric({ precision: 14, scale: 3 }).notNull(),
    unitCostIn: numeric({ precision: 18, scale: 6 }).notNull(),
    stockBefore: numeric({ precision: 14, scale: 3 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('cost_history_product_branch_idx').on(t.productId, t.branchId, t.createdAt),
    foreignKey({
      name: 'cost_history_movement_fk',
      columns: [t.organizationId, t.movementId, t.productId, t.branchId],
      foreignColumns: [
        stockMovement.organizationId,
        stockMovement.id,
        stockMovement.productId,
        stockMovement.branchId,
      ],
    }),
    foreignKey({
      name: 'cost_history_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branch.organizationId, branch.id],
    }),
    foreignKey({
      name: 'cost_history_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
  ],
);
