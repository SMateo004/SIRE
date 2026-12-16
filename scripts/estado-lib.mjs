// Piezas de scripts/estado.mjs sin efectos al importarlas (pnpm test:scripts): edades, bytes, y el
// resumen de errores de los logs de la API. Ver docs/monitoreo.md.

/** «hace 3 h 20 min» a partir de milisegundos. */
export function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'desconocida';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'hace menos de un minuto';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `hace ${hours} h ${minutes % 60} min`;
  return `hace ${Math.floor(hours / 24)} días`;
}

/** «1,5 GB», «265 KB»: la escala más grande en la que el número no baja de 1. */
export function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return `${text.replace('.', ',')} ${units[unit]}`;
}

/** Nivel de pino desde el que una línea es un error (50 = error, 60 = fatal). */
export const ERROR_LEVEL = 50;

/**
 * Cuenta los errores de las líneas de log (JSON de pino, una por línea) desde `since` (ms epoch):
 * total y los mensajes más repetidos. Las líneas que no son JSON o no son errores se ignoran, y del
 * mensaje solo se guarda el texto fijo, nunca los datos de la petición.
 */
export function summarizeErrors(lines, since, top = 5) {
  const counts = new Map();
  let total = 0;
  let last = null;
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof entry?.level !== 'number' || entry.level < ERROR_LEVEL) continue;
    const at = Date.parse(entry.time);
    if (!Number.isFinite(at) || at < since) continue;
    total += 1;
    if (last === null || at > last) last = at;
    const message = String(entry.msg ?? 'sin mensaje').slice(0, 120);
    counts.set(message, (counts.get(message) ?? 0) + 1);
  }
  const common = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top)
    .map(([message, count]) => ({ message, count }));
  return { total, last, common };
}

/** Qué tan grave es cada dato del estado; el comando sale con 1 si alguno es «mal». */
export function judge({
  backupAgeMs,
  migrationsApplied,
  migrationsExpected,
  errors24h,
  freeBytes,
}) {
  const problems = [];
  if (backupAgeMs === null) problems.push('No hay ningún respaldo.');
  else if (backupAgeMs > 36 * 3600 * 1000)
    problems.push('El último respaldo tiene más de 36 horas.');
  if (migrationsApplied < migrationsExpected) {
    problems.push(`Faltan migraciones: ${migrationsApplied} de ${migrationsExpected}.`);
  }
  if (errors24h > 0) problems.push(`${errors24h} errores del servidor en las últimas 24 horas.`);
  if (freeBytes !== null && freeBytes < 5 * 1024 ** 3)
    problems.push('Quedan menos de 5 GB libres.');
  return problems;
}
