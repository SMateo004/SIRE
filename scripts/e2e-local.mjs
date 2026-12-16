// E2E de la web contra un PostgreSQL local, sin Docker: el equivalente local de scripts/e2e-db.sh.
// Crea una base temporal sisrep_test_<aleatorio> en el servidor de la URL de administración (los
// mismos roles y permisos que en CI, packages/db/src/testing/local-postgres.ts), la migra, carga el
// seed ficticio, corre Playwright y la borra al final, también si algo falla.
//
//   node scripts/e2e-local.mjs <archivo con la URL> [argumentos de playwright]
//
// La URL no se imprime: se lee del archivo. Requiere `pnpm --filter @sisrep/api... build`.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createLocalTestDatabase,
  localAdminUrl,
} from '../packages/db/src/testing/local-postgres.ts';

const [urlFile, ...playwrightArgs] = process.argv.slice(2);
if (!urlFile) {
  console.error('Uso: node scripts/e2e-local.mjs <archivo con la URL> [argumentos de playwright]');
  process.exit(2);
}
// Las mismas comprobaciones que los tests: solo un servidor local, nunca en producción.
const adminUrl = localAdminUrl({
  ...process.env,
  DATABASE_URL: readFileSync(urlFile, 'utf8').trim(),
});

function run(args, env, quiet = false) {
  const result = spawnSync('pnpm', args, {
    env,
    stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) throw new Error(`pnpm ${args.join(' ')} terminó con ${result.status}`);
}

const db = await createLocalTestDatabase(adminUrl);
let failed = false;
try {
  const env = {
    ...process.env,
    MIGRATION_DATABASE_URL: db.url('app_owner'),
    DATABASE_URL: db.url('app_rw'),
    SEED_DEV_PASSWORD: randomBytes(18).toString('hex'),
  };
  run(['--filter', '@sisrep/db', 'migrate'], env);
  // El seed exige NODE_ENV=development. Su salida no se muestra: nombra contraseñas ficticias.
  run(
    ['--filter', '@sisrep/api', 'seed:dev', '--', '--yes-dev-seed'],
    { ...env, NODE_ENV: 'development' },
    true,
  );
  run(['--filter', '@sisrep/web', 'e2e', ...playwrightArgs], env);
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  await db.stop();
  console.error('Base temporal de los E2E borrada.');
}
process.exit(failed ? 1 : 0);
