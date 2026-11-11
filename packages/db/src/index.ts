import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export * from './database-target.js';
export * from './schema/index.js';

export type Database = ReturnType<typeof drizzle>;
export interface DatabaseConnection {
  db: Database;
  pool: pg.Pool;
}

// Un pool por proceso. casing debe coincidir con drizzle.config.ts: propiedades camelCase, columnas snake_case.
export function createDatabase(
  connectionString: string,
  poolConfig: Omit<pg.PoolConfig, 'connectionString'> = {},
): DatabaseConnection {
  const pool = new pg.Pool({ ...poolConfig, connectionString });
  return { db: drizzle(pool, { casing: 'snake_case' }), pool };
}

// La transacción que recibe db.transaction(...). AuditService la exige: un evento nunca se escribe fuera
// de la transacción de su mutación (ADR-021 §1).
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
