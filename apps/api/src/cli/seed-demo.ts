import { createDatabase } from '@sisrep/db';
import { parseArgs } from 'node:util';
import { ConfigError, loadCliConfig } from '../infra/config/index.js';
import { DEMO_PRODUCTS, DEMO_SEED, seedDemo } from './seed-demo-core.js';
import { assertDevSeedAllowed, DEV_SEED_ENV, DEV_SEED_FLAG, SeedRefusedError } from './seed-dev.js';

// Uso: pnpm db:seed:demo -- --yes-dev-seed (solo desarrollo o demostración; o ALLOW_DEV_SEED=true).
// Contraseña temporal de los dos usuarios: SEED_DEMO_PASSWORD o una generada, que se cambia al entrar.

let exitCode = 0;
try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: { [DEV_SEED_FLAG.slice(2)]: { type: 'boolean' } },
    strict: true,
  });
  const options = {
    nodeEnv: process.env['NODE_ENV'],
    allow: values[DEV_SEED_FLAG.slice(2)] === true || process.env[DEV_SEED_ENV] === 'true',
    password: process.env['SEED_DEMO_PASSWORD'],
  };
  // Antes de conectarse: un rechazo no toca la base.
  assertDevSeedAllowed(options);

  const config = loadCliConfig(process.env);
  const { db, pool } = createDatabase(config.databaseUrl);
  try {
    const result = await seedDemo(db, options);
    const lines = [
      `Seed de demostración aplicado: "${DEMO_SEED.organization.name}", sucursal "${DEMO_SEED.branches[0]!.name}".`,
      `  Productos: ${result.createdProducts} nuevos de ${DEMO_PRODUCTS.length}; precios aprobados: ${result.pricedProducts}; equivalencias nuevas: ${result.createdEquivalences}; vehículos compatibles nuevos: ${result.createdFitments}.`,
      result.createdUsers.length > 0
        ? `  Usuarios creados: ${result.createdUsers.join(', ')} (contraseña temporal: se cambia al entrar).`
        : '  Usuarios: ya existían, sin cambios.',
    ];
    if (result.generatedPassword) {
      lines.push(
        `  Contraseña temporal de esos usuarios (se muestra una sola vez): ${result.generatedPassword}`,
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
    console.error(`${error.message}\nUso: pnpm db:seed:demo -- ${DEV_SEED_FLAG}`);
  } else {
    console.error('No se pudo aplicar el seed de demostración.', error);
  }
}
process.exit(exitCode);
