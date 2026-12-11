import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { product } from './catalog.js';
import { createdAt, id } from './columns.js';
import { appUser } from './identity.js';
import { location, stockMovement } from './inventory.js';
import { branch, organization } from './tenancy.js';

// Transferencias entre sucursales (OLEADA 2, migración 0030; ADR-016 y ADR-017). Una sola máquina de
// estados: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo desde SOLICITADA.
// Las cantidades siguen siendo kardex: la transferencia solo las refiere (ids de movimiento).

export const transferStatus = pgEnum('transfer_status', [
  'REQUESTED',
  'SENT',
  'RECEIVED',
  'PARTIALLY_RECEIVED',
  'CANCELLED',
]);

const userRef = () => uuid().references(() => appUser.id);

export const transfer = pgTable(
  'transfer',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    // Número legible para el mostrador (T-0001), correlativo por tienda: lo pone un trigger.
    number: integer().notNull().default(0),
    originBranchId: uuid().notNull(),
    destinationBranchId: uuid().notNull(),
    status: transferStatus().notNull().default('REQUESTED'),
    note: text(),
    requestedBy: uuid()
      .notNull()
      .references(() => appUser.id),
    requestedAt: createdAt(),
    sentBy: userRef(),
    sentAt: timestamp({ withTimezone: true }),
    receivedBy: userRef(),
    receivedAt: timestamp({ withTimezone: true }),
    cancelledBy: userRef(),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
  },
  (t) => [
    unique('transfer_org_id_uq').on(t.organizationId, t.id),
    unique('transfer_number_uq').on(t.organizationId, t.number),
    index('transfer_origin_status_idx').on(t.organizationId, t.originBranchId, t.status),
    index('transfer_destination_status_idx').on(t.organizationId, t.destinationBranchId, t.status),
    check('transfer_branches_differ', sql`${t.originBranchId} <> ${t.destinationBranchId}`),
    foreignKey({
      name: 'transfer_origin_fk',
      columns: [t.organizationId, t.originBranchId],
      foreignColumns: [branch.organizationId, branch.id],
    }),
    foreignKey({
      name: 'transfer_destination_fk',
      columns: [t.organizationId, t.destinationBranchId],
      foreignColumns: [branch.organizationId, branch.id],
    }),
    // Cada estado deja sus huellas, y solo las suyas: no hay envío sin quien envió ni cancelación
    // sin motivo.
    check(
      'transfer_status_columns',
      sql`case ${t.status}::text
        when 'REQUESTED' then ${t.sentAt} is null and ${t.receivedAt} is null and ${t.cancelledAt} is null
        when 'SENT' then ${t.sentAt} is not null and ${t.sentBy} is not null
          and ${t.receivedAt} is null and ${t.cancelledAt} is null
        when 'RECEIVED' then ${t.sentAt} is not null and ${t.receivedAt} is not null
          and ${t.receivedBy} is not null and ${t.cancelledAt} is null
        when 'PARTIALLY_RECEIVED' then ${t.sentAt} is not null and ${t.receivedAt} is not null
          and ${t.receivedBy} is not null and ${t.cancelledAt} is null
        when 'CANCELLED' then ${t.cancelledAt} is not null and ${t.cancelledBy} is not null
          and ${t.sentAt} is null and ${t.cancelReason} is not null and btrim(${t.cancelReason}) <> ''
        else false end`,
    ),
  ],
);

export const transferItem = pgTable(
  'transfer_item',
  {
    id: id(),
    organizationId: uuid().notNull(),
    transferId: uuid().notNull(),
    lineNumber: smallint().notNull(),
    productId: uuid().notNull(),
    quantityRequested: numeric({ precision: 14, scale: 3 }).notNull(),
    // Nulos hasta el envío y la recepción.
    quantitySent: numeric({ precision: 14, scale: 3 }),
    quantityReceived: numeric({ precision: 14, scale: 3 }),
    // Costo promedio del origen al enviar: con él entra la mercadería en el destino.
    unitCost: numeric({ precision: 18, scale: 6 }),
    // Zona del destino donde quedó lo recibido.
    destinationLocationId: uuid(),
    destinationBranchId: uuid().notNull(),
    // Faltante (enviado − recibido): queda pendiente en EN_TRÁNSITO del destino, con su motivo.
    differenceReason: text(),
    sendOutMovementId: uuid(),
    sendTransitMovementId: uuid(),
    receiveTransitMovementId: uuid(),
    receiveInMovementId: uuid(),
  },
  (t) => [
    unique('transfer_item_line_uq').on(t.transferId, t.lineNumber),
    unique('transfer_item_product_uq').on(t.transferId, t.productId),
    check('transfer_item_requested_positive', sql`${t.quantityRequested} > 0`),
    check(
      'transfer_item_sent_range',
      sql`${t.quantitySent} is null or (${t.quantitySent} > 0 and ${t.quantitySent} <= ${t.quantityRequested})`,
    ),
    check(
      'transfer_item_received_range',
      sql`${t.quantityReceived} is null
        or (${t.quantitySent} is not null and ${t.quantityReceived} >= 0 and ${t.quantityReceived} <= ${t.quantitySent})`,
    ),
    // Recibir menos de lo enviado exige el motivo.
    check(
      'transfer_item_difference_reason',
      sql`${t.quantityReceived} is null or ${t.quantityReceived} = ${t.quantitySent}
        or (${t.differenceReason} is not null and btrim(${t.differenceReason}) <> '')`,
    ),
    check('transfer_item_cost_not_negative', sql`${t.unitCost} is null or ${t.unitCost} >= 0`),
    foreignKey({
      name: 'transfer_item_transfer_fk',
      columns: [t.organizationId, t.transferId],
      foreignColumns: [transfer.organizationId, transfer.id],
    }),
    foreignKey({
      name: 'transfer_item_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'transfer_item_location_fk',
      columns: [t.organizationId, t.destinationBranchId, t.destinationLocationId],
      foreignColumns: [location.organizationId, location.branchId, location.id],
    }),
    foreignKey({
      name: 'transfer_item_send_out_fk',
      columns: [t.organizationId, t.sendOutMovementId],
      foreignColumns: [stockMovement.organizationId, stockMovement.id],
    }),
    foreignKey({
      name: 'transfer_item_send_transit_fk',
      columns: [t.organizationId, t.sendTransitMovementId],
      foreignColumns: [stockMovement.organizationId, stockMovement.id],
    }),
    foreignKey({
      name: 'transfer_item_receive_transit_fk',
      columns: [t.organizationId, t.receiveTransitMovementId],
      foreignColumns: [stockMovement.organizationId, stockMovement.id],
    }),
    foreignKey({
      name: 'transfer_item_receive_in_fk',
      columns: [t.organizationId, t.receiveInMovementId],
      foreignColumns: [stockMovement.organizationId, stockMovement.id],
    }),
  ],
);

// Resolución de la diferencia de una transferencia (OLEADA 3, migración 0031). Lo que no llegó queda en
// EN_TRÁNSITO del destino; cada resolución es una fila que no se edita ni se borra:
//   REPLENISH  vuelve al origen: sale del tránsito y entra en la zona del origen, al costo del envío;
//   WRITE_OFF  se da de baja: ajuste negativo en el tránsito, pérdida valorada al costo del envío;
//   CLAIM      se reclama: no mueve stock, deja la nota y la diferencia sigue pendiente.
// Pendiente de una línea = enviado − recibido − (reposiciones + bajas).
export const transferDifferenceAction = pgEnum('transfer_difference_action', [
  'REPLENISH',
  'WRITE_OFF',
  'CLAIM',
]);

export const transferDifference = pgTable(
  'transfer_difference',
  {
    id: id(),
    organizationId: uuid().notNull(),
    transferId: uuid().notNull(),
    transferItemId: uuid().notNull(),
    action: transferDifferenceAction().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    reason: text().notNull(),
    // Costo del envío (la línea). Nulo en un reclamo.
    unitCost: numeric({ precision: 18, scale: 6 }),
    // Cantidad × costo, solo en una baja: la pérdida.
    lossValue: numeric({ precision: 18, scale: 6 }),
    // Sale del tránsito (reposición) o ajuste negativo en el tránsito (baja).
    transitMovementId: uuid(),
    // Entrada en la zona del origen (reposición).
    originMovementId: uuid(),
    createdBy: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('transfer_difference_item_idx').on(t.transferItemId),
    check('transfer_difference_quantity_positive', sql`${t.quantity} > 0`),
    check('transfer_difference_reason', sql`btrim(${t.reason}) <> ''`),
    check(
      'transfer_difference_action_columns',
      sql`case ${t.action}::text
        when 'REPLENISH' then ${t.transitMovementId} is not null and ${t.originMovementId} is not null
          and ${t.unitCost} is not null and ${t.lossValue} is null
        when 'WRITE_OFF' then ${t.transitMovementId} is not null and ${t.originMovementId} is null
          and ${t.unitCost} is not null and ${t.lossValue} is not null
        when 'CLAIM' then ${t.transitMovementId} is null and ${t.originMovementId} is null
          and ${t.unitCost} is null and ${t.lossValue} is null
        else false end`,
    ),
    foreignKey({
      name: 'transfer_difference_transfer_fk',
      columns: [t.organizationId, t.transferId],
      foreignColumns: [transfer.organizationId, transfer.id],
    }),
    foreignKey({
      name: 'transfer_difference_item_fk',
      columns: [t.transferItemId],
      foreignColumns: [transferItem.id],
    }),
    foreignKey({
      name: 'transfer_difference_transit_fk',
      columns: [t.organizationId, t.transitMovementId],
      foreignColumns: [stockMovement.organizationId, stockMovement.id],
    }),
    foreignKey({
      name: 'transfer_difference_origin_fk',
      columns: [t.organizationId, t.originMovementId],
      foreignColumns: [stockMovement.organizationId, stockMovement.id],
    }),
  ],
);
