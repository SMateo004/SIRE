import { sql } from 'drizzle-orm';
import { customType, timestamp, uuid } from 'drizzle-orm/pg-core';

// UUIDv7 (ordenable por tiempo). La función la crea la migración 0000; la app también puede generarlos (IDEM-02).
export const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuid_generate_v7()`);

export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

// Lo mantiene el trigger set_updated_at (migración 0002), no la aplicación.
export const updatedAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});
