import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createDatabase } from './index.js';

export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

// Las migraciones se aplican siempre como app_owner, nunca con el rol de la aplicación.
export async function runMigrations(connectionString: string): Promise<void> {
  const { db, pool } = createDatabase(connectionString);
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

// Borra todo lo que crearon las migraciones y las vuelve a aplicar. Solo para desarrollo y tests.
export async function resetDatabase(connectionString: string): Promise<void> {
  const pool = new pg.Pool({ connectionString });
  try {
    await pool.query(
      'DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;',
    );
  } finally {
    await pool.end();
  }
  await runMigrations(connectionString);
}

export function ownerConnectionString(env: NodeJS.ProcessEnv = process.env): string {
  const url = env['MIGRATION_DATABASE_URL'];
  if (url) return url;
  if (env['NODE_ENV'] === 'production') {
    throw new Error('Falta MIGRATION_DATABASE_URL');
  }
  // Valores de desarrollo de docker-compose.yml.
  const password = env['APP_OWNER_PASSWORD'] || 'dev_only_owner';
  const port = env['DB_PORT'] || '5432';
  const database = env['POSTGRES_DB'] || 'sisrep';
  return `postgres://app_owner:${encodeURIComponent(password)}@localhost:${port}/${database}`;
}
