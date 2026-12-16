// Respaldos de la base local: lo que comparten pnpm backup, backup:restore y backup:verify
// (scripts/backup.mjs y scripts/backup-verify.mjs). Ver docs/respaldos.md.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import pg from '../packages/db/node_modules/pg/lib/index.js';
import { localAdminUrl } from '../packages/db/src/testing/local-postgres.ts';
import {
  RESTORE_DB_PREFIX,
  assertDatabaseName,
  backupFileName,
  backupsOf,
  driveRoot,
  neededBytes,
  pgBinDir,
  spaceProblem,
  toPrune,
} from './backup-lib.mjs';

export class BackupError extends Error {}

export const URL_FILE = process.env['SISREP_DB_URL_FILE'] ?? 'C:\\secretos\\sisrep-db-url.txt';
export const SOURCE_DB = assertDatabaseName(process.env['SISREP_BACKUP_DB'] ?? 'sisrep_demo');
export const BACKUP_DIR = resolve(
  process.env['SISREP_BACKUP_DIR'] ??
    join(process.env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'), 'sisrep-respaldos'),
);
export const KEEP = Number(process.env['SISREP_BACKUP_KEEP'] ?? 14);

export function adminUrl() {
  if (!existsSync(URL_FILE)) {
    throw new BackupError(
      `No existe ${URL_FILE}. Escribe ahí la URL de administración (SISREP_DB_URL_FILE).`,
    );
  }
  try {
    return localAdminUrl({ ...process.env, DATABASE_URL: readFileSync(URL_FILE, 'utf8').trim() });
  } catch (error) {
    // El mensaje de localAdminUrl nombra el host, nunca la contraseña.
    const message = error instanceof Error ? error.message : String(error);
    throw new BackupError(`Respaldos solo de un PostgreSQL local. ${message}`);
  }
}

export function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

export async function connect(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

export async function withClient(url, work) {
  const client = await connect(url);
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Variables PG* para pg_dump y pg_restore: la contraseña viaja por el entorno, no por argv. */
function pgEnv(url, database) {
  const u = new URL(url);
  return {
    ...process.env,
    PGHOST: u.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: database,
    PGAPPNAME: 'sisrep-backup',
  };
}

async function serverMajor(url) {
  return withClient(url, async (c) => {
    const { rows } = await c.query("select current_setting('server_version_num')::int as v");
    return Math.floor(rows[0].v / 10000);
  });
}

async function tool(url, name) {
  const dir = pgBinDir(await serverMajor(url));
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return dir ? join(dir, exe) : exe;
}

/** Corre pg_dump o pg_restore. Si falla, muestra su salida de error (no trae la contraseña). */
function run(exe, args, env) {
  const result = spawnSync(exe, args, { env, encoding: 'utf8', windowsHide: true });
  if (result.error) {
    throw new BackupError(
      `No se pudo ejecutar ${basename(exe)} (${result.error.message}). Define PG_BIN con la carpeta bin de PostgreSQL.`,
    );
  }
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '');
    throw new BackupError(`${basename(exe)} terminó con código ${result.status}.`);
  }
  return result.stdout;
}

export function log(line) {
  mkdirSync(BACKUP_DIR, { recursive: true });
  appendFileSync(join(BACKUP_DIR, 'respaldos.log'), `${new Date().toISOString()} ${line}\n`);
}

export const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * pg_dump en formato custom a `dir`. Escribe primero `.partial` y lo renombra cuando pg_restore puede
 * leer su índice: una copia cortada nunca queda con el nombre de una buena ni cuenta para la retención.
 */
export async function dump(url, database, dir, snapshot) {
  const pgDump = await tool(url, 'pg_dump');
  const pgRestore = await tool(url, 'pg_restore');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, backupFileName(database));
  const partial = `${file}.partial`;
  const env = pgEnv(url, database);
  try {
    run(
      pgDump,
      ['--format=custom', `--file=${partial}`, ...(snapshot ? [`--snapshot=${snapshot}`] : [])],
      env,
    );
    run(pgRestore, ['--list', partial], env);
    renameSync(partial, file);
  } finally {
    rmSync(partial, { force: true });
  }
  return file;
}

/** Espacio libre de la unidad de `dir` (la carpeta puede no existir todavía), o null si no se puede medir. */
function freeBytesOf(dir) {
  let probe = dir;
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  try {
    const { bavail, bsize } = statfsSync(probe);
    return Number(bavail) * Number(bsize);
  } catch {
    return null;
  }
}

/** Falla con un mensaje claro, antes de gastar tiempo en pg_dump, si la unidad no está o no tiene lugar. */
async function assertSpace(url) {
  const driveExists = existsSync(driveRoot(BACKUP_DIR));
  const databaseBytes = await withClient(url, async (c) => {
    const { rows } = await c.query('select pg_database_size($1)::bigint as n', [SOURCE_DB]);
    return Number(rows[0].n);
  });
  const previous = existsSync(BACKUP_DIR) ? backupsOf(readdirSync(BACKUP_DIR), SOURCE_DB) : [];
  const lastBytes = previous[0] ? statSync(join(BACKUP_DIR, previous[0])).size : 0;
  const problem = spaceProblem({
    dir: BACKUP_DIR,
    driveExists,
    freeBytes: driveExists ? freeBytesOf(BACKUP_DIR) : null,
    needed: neededBytes(databaseBytes, lastBytes),
  });
  if (problem) {
    if (driveExists) log(`FALLA ${problem}`);
    throw new BackupError(problem);
  }
}

export async function backup() {
  const url = adminUrl();
  await assertSpace(url);
  const file = await dump(url, SOURCE_DB, BACKUP_DIR);
  const size = statSync(file).size;
  const pruned = toPrune(readdirSync(BACKUP_DIR), SOURCE_DB, KEEP);
  for (const name of pruned) rmSync(join(BACKUP_DIR, name));
  log(`OK ${basename(file)} ${size} bytes; borradas ${pruned.length}`);
  console.log(`Copia de ${SOURCE_DB}: ${file} (${megabytes(size)}).`);
  console.log(
    `Se conservan las últimas ${KEEP}${pruned.length ? `; borradas: ${pruned.join(', ')}` : ''}.`,
  );
}

function newRestoreName() {
  const stamp = backupFileName('', new Date()).slice(1, -5).replace('-', '_');
  return `${RESTORE_DB_PREFIX}${stamp}_${randomBytes(3).toString('hex')}`;
}

/** Restaura `file` en una base nueva. Nunca toca una base existente. Devuelve su nombre. */
export async function restoreInto(url, file) {
  const database = newRestoreName();
  await withClient(url, async (c) => {
    await c.query(`create database ${database}`);
    // Como la base de la demo: solo app_rw (y el dueño) se conectan; mensajes en inglés.
    await c.query(`revoke all on database ${database} from public`);
    await c.query(`grant connect on database ${database} to app_rw`);
    await c.query(`alter database ${database} set lc_messages = 'C'`);
  });
  try {
    run(
      await tool(url, 'pg_restore'),
      ['--exit-on-error', '--single-transaction', `--dbname=${database}`, file],
      pgEnv(url, database),
    );
  } catch (error) {
    await dropRestore(url, database);
    throw error;
  }
  return database;
}

export async function dropRestore(url, database) {
  if (!database.startsWith(RESTORE_DB_PREFIX)) {
    throw new BackupError(`Solo se borran bases ${RESTORE_DB_PREFIX}…: ${database} no lo es.`);
  }
  assertDatabaseName(database);
  await withClient(url, (c) => c.query(`drop database if exists ${database} with (force)`));
}

function latestBackup() {
  const files = existsSync(BACKUP_DIR) ? backupsOf(readdirSync(BACKUP_DIR), SOURCE_DB) : [];
  if (files.length === 0) throw new BackupError(`No hay copias de ${SOURCE_DB} en ${BACKUP_DIR}.`);
  return join(BACKUP_DIR, files[0]);
}

export async function restore(args) {
  const url = adminUrl();
  if (args[0] === '--borrar') {
    if (!args[1]) throw new BackupError('Uso: pnpm backup:restore --borrar sisrep_restore_…');
    await dropRestore(url, args[1]);
    console.log(`Base ${args[1]} borrada.`);
    return;
  }
  const file = args[0] ? resolve(args[0]) : latestBackup();
  if (!existsSync(file)) throw new BackupError(`No existe ${file}.`);
  const database = await restoreInto(url, file);
  console.log(`Restaurada ${basename(file)} en la base nueva ${database}.`);
  console.log(`Para borrarla: pnpm backup:restore --borrar ${database}`);
}
