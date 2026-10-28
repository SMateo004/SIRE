import { createDatabase } from '@sisrep/db';
import { ConfigError, loadConfig } from '../infra/config/index.js';
import { DEV_SEED, SeedRefusedError, seedDev } from './seed-dev.js';

// Uso: pnpm db:seed (solo desarrollo). Contraseña de los usuarios: SEED_DEV_PASSWORD o una generada.

let exitCode = 0;
try {
  const config = loadConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await seedDev(db, {
      nodeEnv: process.env['NODE_ENV'],
      password: process.env['SEED_DEV_PASSWORD'],
    });
    const lines = [
      `Seed de desarrollo aplicado: "${DEV_SEED.organization.name}", ${DEV_SEED.branches.length} sucursales (incluida la central), ${DEV_SEED.roles.length} roles.`,
      result.createdUsers.length > 0
        ? `  Usuarios creados: ${result.createdUsers.join(', ')}`
        : '  Usuarios: ya existían, sin cambios.',
    ];
    if (result.generatedPassword) {
      lines.push(
        `  Contraseña generada para esos usuarios (se muestra una sola vez): ${result.generatedPassword}`,
      );
    }
    console.log(lines.join('\n'));
  } finally {
    await pool.end();
  }
} catch (error) {
  exitCode = 1;
  if (error instanceof SeedRefusedError || error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('No se pudo aplicar el seed.', error);
  }
}
process.exit(exitCode);
