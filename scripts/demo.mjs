// Demo con el dueño en esta PC, sobre el PostgreSQL instalado, sin Docker (docs/demo-dueno.md).
//
//   pnpm demo:up     crea la base sisrep_demo, la migra, carga seed:demo y arranca la API, que sirve
//                    también la web (WEB_ROOT), en http://localhost:8080 (DEMO_PORT para otro).
//   pnpm demo:down   detiene la API y borra la base y las llaves de la demo.
//
// Para correr una segunda demo al lado de otra: DEMO_DATABASE (sisrep_demo_<algo>), DEMO_PORT y
// SISREP_DEMO_DIR distintos.
//
// La URL de administración (una cuenta con CREATEDB y CREATEROLE, como postgres) se lee de un archivo
// fuera del repo: SISREP_DB_URL_FILE, o C:\secretos\sisrep-db-url.txt. No se imprime. Requiere
// `pnpm build`. Lo de la demo (llaves del 2FA y de las sesiones, PID y log de la API) queda en
// SISREP_DEMO_DIR, o %LOCALAPPDATA%\sisrep-demo, fuera del repo; demo:down lo borra.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from '../packages/db/node_modules/pg/lib/index.js';
import { localAdminUrl, localRolePassword } from '../packages/db/src/testing/local-postgres.ts';

const ROOT = resolve(import.meta.dirname, '..');
// DEMO_DATABASE: otra base para no pisar la demo de otra sesión en el mismo servidor.
const DATABASE = process.env['DEMO_DATABASE'] ?? 'sisrep_demo';
if (!/^sisrep_demo[a-z0-9_]*$/.test(DATABASE)) {
  console.error('DEMO_DATABASE debe empezar con sisrep_demo y llevar solo a-z, 0-9 y _.');
  process.exit(1);
}
const PORT = Number(process.env['DEMO_PORT'] ?? 8080);
const URL_FILE = process.env['SISREP_DB_URL_FILE'] ?? 'C:\\secretos\\sisrep-db-url.txt';
const STATE_DIR =
  process.env['SISREP_DEMO_DIR'] ??
  join(process.env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'), 'sisrep-demo');
const KEYS_FILE = join(STATE_DIR, 'llaves.env');
const PID_FILE = join(STATE_DIR, 'api.pid');
const LOG_FILE = join(STATE_DIR, 'api.log');
const WEB_URL = `http://localhost:${PORT}`;

class DemoError extends Error {}

function adminUrl() {
  if (!existsSync(URL_FILE)) {
    throw new DemoError(
      `No existe ${URL_FILE}. Escribe ahí la URL de administración (SISREP_DB_URL_FILE).`,
    );
  }
  // Solo un servidor local y nunca en producción (las mismas reglas que los tests).
  return localAdminUrl({ ...process.env, DATABASE_URL: readFileSync(URL_FILE, 'utf8').trim() });
}

function withDatabase(url, database, user, password) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  if (user) {
    u.username = encodeURIComponent(user);
    u.password = encodeURIComponent(password);
  }
  return u.toString();
}

async function admin(url, work) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Corre un comando de Node del repo. La salida de error se muestra; la normal, si `show`. */
function node(script, env, args = [], show = false) {
  const result = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '');
    throw new DemoError(`Falló ${script} (código ${result.status}).`);
  }
  if (show) process.stdout.write(result.stdout);
  return result.stdout;
}

function parseEnv(text) {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitReady() {
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/health/ready`);
      if (response.ok) return;
    } catch {
      // Todavía no escucha.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new DemoError(`La API no quedó lista en 60 s. Mira ${LOG_FILE}.`);
}

async function up(seedPassword) {
  for (const built of [
    'apps/api/dist/main.js',
    'apps/web/dist/index.html',
    'packages/db/dist/cli/migrate.js',
  ]) {
    if (!existsSync(join(ROOT, built))) throw new DemoError(`Falta ${built}: corre pnpm build.`);
  }
  if (existsSync(PID_FILE) && running(Number(readFileSync(PID_FILE, 'utf8')))) {
    throw new DemoError(
      `La demo ya está arriba en ${WEB_URL}. Para empezar de cero: pnpm demo:down.`,
    );
  }
  const url = adminUrl();
  const password = localRolePassword(url);

  await admin(url, async (client) => {
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [
      DATABASE,
    ]);
    if (rowCount === 1) {
      throw new DemoError(`La base ${DATABASE} ya existe. Para empezar de cero: pnpm demo:down.`);
    }
    await client.query(`create database ${DATABASE}`);
  });
  console.log(`Base ${DATABASE} creada.`);

  const ownerUrl = withDatabase(url, DATABASE, 'app_owner', password);
  const appUrl = withDatabase(url, DATABASE, 'app_rw', password);
  node('packages/db/dist/cli/bootstrap.js', {
    DATABASE_ADMIN_URL: withDatabase(url, DATABASE),
    APP_RW_PASSWORD: password,
    APP_OWNER_PASSWORD: password,
  });
  // Mensajes del servidor en inglés, como en CI y en los tests locales.
  await admin(url, (client) => client.query(`alter database ${DATABASE} set lc_messages = 'C'`));
  node('packages/db/dist/cli/migrate.js', {
    MIGRATION_DATABASE_URL: ownerUrl,
    NODE_ENV: 'development',
  });
  console.log('Roles y migraciones listos.');

  // Llaves fijas: si la API se reinicia durante la demo, el admin sigue entrando con su 2FA.
  mkdirSync(STATE_DIR, { recursive: true });
  const keys = [
    node('apps/api/dist/cli/gen-mfa-keys.js', {}),
    node('apps/api/dist/cli/gen-jwt-key.js', {}),
  ].join('\n');
  writeFileSync(KEYS_FILE, keys, { mode: 0o600 });

  console.log('');
  node(
    'apps/api/dist/cli/seed-demo.js',
    {
      DATABASE_URL: appUrl,
      NODE_ENV: 'development',
      ...(seedPassword && { SEED_DEMO_PASSWORD: seedPassword }),
    },
    ['--yes-dev-seed'],
    true,
  );

  const log = openSync(LOG_FILE, 'a');
  const api = spawn(process.execPath, [join(ROOT, 'apps/api/dist/main.js')], {
    cwd: join(ROOT, 'apps/api'),
    env: {
      ...process.env,
      ...parseEnv(keys),
      NODE_ENV: 'development',
      PORT: String(PORT),
      DATABASE_URL: appUrl,
      WEB_ROOT: join(ROOT, 'apps/web/dist'),
      AUTH_ALLOWED_ORIGINS: WEB_URL,
      LOG_LEVEL: 'warn',
    },
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  writeFileSync(PID_FILE, String(api.pid));
  api.unref();
  await waitReady();

  console.log(`
Demo lista en ${WEB_URL}
  admin     Admin: al entrar cambia la contraseña temporal y enrola el 2FA.
  vendedor  Vendedor de la Casa central: al entrar cambia la contraseña temporal.
La contraseña temporal de los dos es la que mostró el seed (arriba), una sola vez.
Guion: docs/demo-dueno.md. Log de la API: ${LOG_FILE}. Para terminar: pnpm demo:down.`);
}

async function down() {
  if (existsSync(PID_FILE)) {
    const pid = Number(readFileSync(PID_FILE, 'utf8'));
    if (running(pid)) {
      if (process.platform === 'win32') {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        process.kill(pid, 'SIGTERM');
      }
      console.log('API detenida.');
    }
  }
  const url = adminUrl();
  await admin(url, (client) => client.query(`drop database if exists ${DATABASE} with (force)`));
  console.log(`Base ${DATABASE} borrada.`);
  rmSync(STATE_DIR, { recursive: true, force: true });
  console.log(
    'Llaves y log de la demo borrados. Los roles app_owner y app_rw quedan (los usan los tests).',
  );
}

/**
 * Ensayo del guion (apps/web/e2e/demo): una demo nueva con una contraseña temporal generada, que se
 * pasa a Playwright y no se muestra; al terminar la baja (DEMO_KEEP=1 la deja arriba para mirarla).
 */
async function rehearse() {
  await down();
  const password = randomBytes(18).toString('base64url');
  await up(password);
  const result = spawnSync(
    'pnpm',
    ['--filter', '@sisrep/web', 'exec', 'playwright', 'test', '-c', 'playwright.demo.config.ts'],
    {
      cwd: ROOT,
      env: { ...process.env, DEMO_PASSWORD: password, DEMO_URL: WEB_URL },
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );
  if (process.env['DEMO_KEEP'] !== '1') await down();
  if (result.status !== 0)
    throw new DemoError('El ensayo falló: ver apps/web/playwright-report/demo.');
}

const command = process.argv[2];
try {
  if (command === 'up') await up();
  else if (command === 'down') await down();
  else if (command === 'ensayo') await rehearse();
  else throw new DemoError('Uso: node scripts/demo.mjs up|down|ensayo');
} catch (error) {
  console.error(error instanceof DemoError ? error.message : error);
  process.exitCode = 1;
}
