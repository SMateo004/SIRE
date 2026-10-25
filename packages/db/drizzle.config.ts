import { defineConfig } from 'drizzle-kit';

// Solo para generar migraciones (drizzle-kit generate). Se aplican con src/migrate.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  casing: 'snake_case',
});
