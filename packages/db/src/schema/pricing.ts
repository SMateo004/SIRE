import { sql } from 'drizzle-orm';
import { check, index, numeric, pgTable, text, uuid } from 'drizzle-orm/pg-core';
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
