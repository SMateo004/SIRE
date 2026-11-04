import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import {
  assertDevSeedAllowed,
  DEV_SEED,
  DEV_SEED_ENV,
  DEV_SEED_FLAG,
  SeedRefusedError,
  seedDev,
} from './seed-dev.js';

// Uso: pnpm db:seed -- --yes-dev-seed (solo desarrollo; o ALLOW_DEV_SEED=true).
// Contraseña de los usuarios: SEED_DEV_PASSWORD o una generada.

let exitCode = 0;
try {
  const { values } = parseArgs({
    // `pnpm db:seed -- --yes-dev-seed` deja pasar el `--` literal: se ignora.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: { [DEV_SEED_FLAG.slice(2)]: { type: 'boolean' } },
    strict: true,
  });
  const options = {
    nodeEnv: process.env['NODE_ENV'],
    allow: values[DEV_SEED_FLAG.slice(2)] === true || process.env[DEV_SEED_ENV] === 'true',
    password: process.env['SEED_DEV_PASSWORD'],
  };
  // Antes de conectarse: un rechazo no toca la base.
  assertDevSeedAllowed(options);

  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await seedDev(db, options);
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
  } else if (
    error instanceof TypeError &&
    String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
  ) {
    console.error(`${error.message}\nUso: pnpm db:seed -- ${DEV_SEED_FLAG}`);
  } else {
    console.error('No se pudo aplicar el seed.', error);
  }
}
process.exit(exitCode);
