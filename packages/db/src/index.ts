import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export * from './schema/index.js';

export type Database = ReturnType<typeof drizzle>;

// Un pool por proceso. casing debe coincidir con drizzle.config.ts: propiedades camelCase, columnas snake_case.
export function createDatabase(connectionString: string): { db: Database; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString });
  return { db: drizzle(pool, { casing: 'snake_case' }), pool };
}
