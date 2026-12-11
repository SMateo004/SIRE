// pnpm estado: una pantalla con lo que hay que mirar para saber si el sistema está sano, sin servicios
// externos (docs/monitoreo.md): edad del último respaldo, tamaño de la base, migraciones aplicadas,
// errores recientes de los logs de la API y espacio en disco. Solo lee. Sale con 1 si algo está mal.
//
// Usa los mismos ajustes que pnpm backup: SISREP_DB_URL_FILE, SISREP_BACKUP_DB, SISREP_BACKUP_DIR.
// Los logs se buscan en SISREP_LOG_DIR (por defecto %LOCALAPPDATA%\sisrep-logs, la misma carpeta que
// usa la API con LOG_DIR). Nunca imprime la URL de la base, contraseñas ni datos de las peticiones.
import { existsSync, readFileSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BACKUP_DIR, SOURCE_DB, adminUrl, withClient, withDatabase } from './backup-core.mjs';
import { backupsOf } from './backup-lib.mjs';
import { formatAge, formatBytes, judge, summarizeErrors } from './estado-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = resolve(
  process.env['SISREP_LOG_DIR'] ??
    join(process.env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'), 'sisrep-logs'),
);
const DAY = 24 * 3600 * 1000;

function freeOf(path) {
  let probe = path;
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  try {
    const { bavail, bsize } = statfsSync(probe);
    return Number(bavail) * Number(bsize);
  } catch {
    return null;
  }
}

function lastBackup() {
  if (!existsSync(BACKUP_DIR)) return null;
  const [newest] = backupsOf(readdirSync(BACKUP_DIR), SOURCE_DB);
  if (!newest) return null;
  const { mtimeMs, size } = statSync(join(BACKUP_DIR, newest));
  return { name: newest, ageMs: Date.now() - mtimeMs, size };
}

function recentErrors() {
  if (!existsSync(LOG_DIR)) return null;
  const since = Date.now() - DAY;
  const lines = readdirSync(LOG_DIR)
    .filter((name) => /^api-.*\.log$/.test(name))
    .filter((name) => statSync(join(LOG_DIR, name)).mtimeMs >= since)
    .flatMap((name) => readFileSync(join(LOG_DIR, name), 'utf8').split('\n'));
  return summarizeErrors(lines, since);
}

const out = [];
const say = (line = '') => out.push(line);
const journal = JSON.parse(
  readFileSync(join(root, 'packages', 'db', 'migrations', 'meta', '_journal.json'), 'utf8'),
);
const expected = journal.entries.length;

let size = null;
let applied = 0;
let databaseError = null;
try {
  const url = withDatabase(adminUrl(), SOURCE_DB);
  await withClient(url, async (c) => {
    size = Number((await c.query('select pg_database_size(current_database()) as n')).rows[0].n);
    applied = (await c.query('select count(*)::int as n from drizzle.__drizzle_migrations')).rows[0]
      .n;
  });
} catch (error) {
  // El mensaje de pg no trae la contraseña.
  databaseError = error instanceof Error ? error.message : String(error);
}

const backup = lastBackup();
const errors = recentErrors();
const backupFree = freeOf(BACKUP_DIR);
const repoFree = freeOf(root);

say(`Estado de ${SOURCE_DB} (${new Date().toLocaleString('es-BO')})`);
say('');
say(
  backup
    ? `Último respaldo:     ${backup.name}, ${formatAge(backup.ageMs)} (${formatBytes(backup.size)})`
    : `Último respaldo:     ninguno en ${BACKUP_DIR}`,
);
say(
  databaseError
    ? `Base de datos:       no se pudo leer (${databaseError})`
    : `Tamaño de la base:   ${formatBytes(size)}`,
);
say(
  databaseError
    ? 'Migraciones:        sin datos'
    : `Migraciones:        ${applied} aplicadas de ${expected} que trae esta versión`,
);
say(
  errors === null
    ? `Errores recientes:   sin carpeta de logs (${LOG_DIR}); la API escribe ahí con LOG_DIR`
    : `Errores recientes:   ${errors.total} en las últimas 24 horas`,
);
for (const { message, count } of errors?.common ?? [])
  say(`                       ${count} × ${message}`);
if (errors?.last) say(`                       el último, ${formatAge(Date.now() - errors.last)}`);
say(
  `Espacio libre:       respaldos ${backupFree === null ? 'sin datos' : formatBytes(backupFree)} · repositorio ${repoFree === null ? 'sin datos' : formatBytes(repoFree)}`,
);

const problems = judge({
  backupAgeMs: backup ? backup.ageMs : null,
  migrationsApplied: databaseError ? 0 : applied,
  migrationsExpected: expected,
  errors24h: errors?.total ?? 0,
  freeBytes: backupFree,
});
if (databaseError) problems.push('No se pudo leer la base.');
say('');
if (problems.length === 0) say('Todo bien.');
else for (const p of problems) say(`ATENCIÓN: ${p}`);
console.log(out.join('\n'));
process.exitCode = problems.length === 0 ? 0 : 1;
