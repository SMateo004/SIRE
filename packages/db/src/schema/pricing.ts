import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { product } from './catalog.js';
import { createdAt, id } from './columns.js';
import { appUser } from './identity.js';
import { organization } from './tenancy.js';

// Conceptual: precio_historial (F13, ADR-017). Solo inserción: el precio vigente de un producto es su
// última fila. Un precio por organización, en BOB (ADR-017 §5; decisión 25).
//
// [SUPUESTO V-19] Sin la columna de margen de CLAUDE.md §6: el costo es por sucursal y el precio es
// de la organización, así que no hay un margen único que guardar. La venta congela el suyo en
// sale_item. Agregarla después es aditivo.
export const priceHistory = pgTable(
  'price_history',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid()
      .notNull()
      .references(() => product.id),
    price: numeric({ precision: 18, scale: 4 }).notNull(),
    currency: text().notNull().default('BOB'),
    reason: text(),
    approvedByUserId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('price_history_product_idx').on(t.organizationId, t.productId, t.createdAt),
    check('price_history_price_ck', sql`${t.price} > 0`),
    check('price_history_currency_ck', sql`${t.currency} = 'BOB'`),
  ],
);

// Conceptual: regla_tributaria (ADR-015, CLAUDE.md §6). Versionada: un cambio de tasa es una fila
// nueva con su vigencia, nunca una edición. La tasa vigente en un instante es la fila activa con el
// mayor valid_from que no lo supere; el fin de una vigencia es el comienzo de la siguiente, así que no
// se guarda (ninguna fila se cierra a mano). Lo único que se puede cambiar es anular una vigencia que
// todavía no empezó (trigger tax_rule_guard, migración 0019). IVA e IT se cambian juntos: las dos
// filas de un cambio tienen el mismo valid_from.
export const taxRule = pgTable(
  'tax_rule',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    name: text().notNull(),
    rate: numeric({ precision: 7, scale: 4 }).notNull(),
    // Lectura A de D-04 [SUPUESTO]: las cargas son sobre la venta. COST queda para la lectura B.
    base: text().notNull().default('SALE'),
    validFrom: timestamp({ withTimezone: true }).notNull(),
    active: boolean().notNull().default(true),
    reason: text().notNull(),
    // Nulo solo en las filas que creó la migración 0019 desde organization_setting.
    createdByUserId: uuid().references(() => appUser.id),
    createdAt: createdAt(),
    cancelledByUserId: uuid().references(() => appUser.id),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelReason: text(),
  },
  (t) => [
    uniqueIndex('tax_rule_active_uq')
      .on(t.organizationId, t.name, t.validFrom)
      .where(sql`${t.active}`),
    index('tax_rule_lookup_idx').on(t.organizationId, t.name, t.validFrom),
    check('tax_rule_name_ck', sql`${t.name} IN ('IVA', 'IT')`),
    check('tax_rule_base_ck', sql`${t.base} = 'SALE'`),
    check('tax_rule_rate_ck', sql`${t.rate} >= 0 AND ${t.rate} < 1`),
    check('tax_rule_reason_ck', sql`length(btrim(${t.reason})) > 0`),
    check(
      'tax_rule_cancel_ck',
      sql`(${t.active}) = (${t.cancelledAt} IS NULL)
        AND (${t.cancelledAt} IS NULL) = (${t.cancelledByUserId} IS NULL)
        AND (${t.cancelledAt} IS NULL) = (${t.cancelReason} IS NULL)`,
    ),
  ],
);
