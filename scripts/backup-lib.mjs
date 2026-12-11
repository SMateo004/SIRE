// Piezas de scripts/backup.mjs sin efectos al importarlas: nombres de archivo, retención, elección
// de pg_dump y comparación de conteos. Las prueba scripts/backup-lib.test.mjs (pnpm test:scripts).
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Prefijo de las bases que crea backup:restore. Solo esas se pueden borrar con --borrar. */
export const RESTORE_DB_PREFIX = 'sisrep_restore_';

const pad = (n) => String(n).padStart(2, '0');

/** `sisrep_demo-20261202-213000.dump`, en hora local: el orden alfabético es el cronológico. */
export function backupFileName(database, date = new Date()) {
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${database}-${day}-${time}.dump`;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Las copias de esa base en la carpeta, de la más nueva a la más vieja. Ignora cualquier otro archivo. */
export function backupsOf(fileNames, database) {
  const pattern = new RegExp(`^${escapeRegExp(database)}-\\d{8}-\\d{6}\\.dump$`);
  return fileNames
    .filter((name) => pattern.test(name))
    .sort()
    .reverse();
}

/** Qué copias borrar para quedarse con las `keep` más nuevas. */
export function toPrune(fileNames, database, keep) {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error('SISREP_BACKUP_KEEP debe ser un entero mayor o igual a 1.');
  }
  return backupsOf(fileNames, database).slice(keep);
}

/** Nombre de base válido para usar sin comillas: minúsculas, dígitos y guion bajo. */
export function assertDatabaseName(name) {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) {
    throw new Error(`Nombre de base no admitido: ${name}`);
  }
  return name;
}

/**
 * Carpeta de pg_dump y pg_restore: PG_BIN si está; si no, la instalación de Windows de la misma
 * versión mayor que el servidor (un pg_dump más viejo que el servidor se niega a copiar, y uno más
 * nuevo puede generar sentencias que el servidor no entiende al restaurar); si no, el PATH.
 */
export function pgBinDir(serverMajor, env = process.env, exists = existsSync) {
  if (env['PG_BIN']) return env['PG_BIN'];
  const programFiles = env['ProgramFiles'] ?? 'C:\\Program Files';
  const candidate = join(programFiles, 'PostgreSQL', String(serverMajor), 'bin');
  const exe = process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump';
  return exists(join(candidate, exe)) ? candidate : null;
}

/** Diferencias entre dos conteos por tabla: [{ table, source, restored }]. */
export function countDifferences(source, restored) {
  const tables = [...new Set([...Object.keys(source), ...Object.keys(restored)])].sort();
  return tables
    .filter((t) => source[t] !== restored[t])
    .map((t) => ({ table: t, source: source[t] ?? null, restored: restored[t] ?? null }));
}

const MB = 1024 * 1024;
/** Margen sobre el tamaño de la base: pg_dump comprime, pero la copia nueva convive con las 14 viejas. */
export const SPACE_HEADROOM = 200 * MB;

/** Qué se necesita libre antes de copiar: lo que ocupa la base (o la última copia, si fue mayor) y un margen. */
export function neededBytes(databaseBytes, lastBackupBytes = 0) {
  return Math.max(databaseBytes, lastBackupBytes) + SPACE_HEADROOM;
}

/**
 * Problema de espacio o de unidad de la carpeta de copias, en español, o null si está bien.
 * `driveExists` dice si existe la raíz de la unidad (D:\); `freeBytes` es null si no se pudo medir.
 */
export function spaceProblem({ dir, driveExists, freeBytes, needed }) {
  if (!driveExists) {
    return `La unidad de ${dir} no existe o no está conectada: no se hizo la copia. Conecta el disco o cambia la carpeta (SISREP_BACKUP_DIR).`;
  }
  if (freeBytes === null) {
    return `No se pudo medir el espacio libre de ${dir}: no se hizo la copia.`;
  }
  if (freeBytes < needed) {
    return `No hay espacio para el respaldo en ${dir}: libres ${Math.floor(freeBytes / MB)} MB, se necesitan al menos ${Math.ceil(needed / MB)} MB. Libera espacio en esa unidad o elige otra carpeta (SISREP_BACKUP_DIR). No se hizo la copia.`;
  }
  return null;
}

/** Raíz de la unidad de una ruta de Windows («D:\» para «D:\respaldos»); en otros sistemas, «/». */
export function driveRoot(dir) {
  const m = /^([A-Za-z]:)[\\/]/.exec(dir);
  return m ? `${m[1]}\\` : '/';
}
