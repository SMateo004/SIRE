import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../../infra/config/index.js';

export const STALE_BACKUP_HOURS = 36;
/** La verificación es semanal: con más de 8 días, la de esta semana no corrió. */
export const STALE_VERIFICATION_DAYS = 8;
const HOUR = 3_600_000;

export type BackupState = 'ok' | 'stale' | 'missing' | 'unconfigured';
export type VerificationState = 'ok' | 'failed' | 'stale' | 'missing' | 'unconfigured';
export type ErrorsState = 'ok' | 'attention' | 'unconfigured';

export interface SystemStatus {
  generatedAt: string;
  staleAfterHours: number;
  verificationStaleAfterDays: number;
  backup: { state: BackupState; lastAt: string | null; ageHours: number | null };
  verification: { state: VerificationState; at: string | null };
  errors: { state: ErrorsState; count24h: number; lastAt: string | null };
}

const BACKUP_FILE = /^.+-\d{8}-\d{6}\.dump$/;
const API_LOG = /^api-\d{4}-\d{2}-\d{2}(?:\.\d+)?\.log$/;
// Líneas de verificacion.log: «2026-12-05T09:50:34-04:00 OK (código 0): …». Solo se lee la fecha y el estado.
const VERIFICATION_LINE = /^(\d{4}-\d{2}-\d{2}T\S+)\s+(OK|FALLA)\b/;

/** Última verificación (la última línea que se entiende), sin devolver el texto del resumen. */
export function parseVerification(text: string): { at: Date; ok: boolean } | null {
  const lines = text.split('\n').reverse();
  for (const line of lines) {
    const m = VERIFICATION_LINE.exec(line.trim());
    const at = m ? new Date(m[1]!) : null;
    if (m && at && !Number.isNaN(at.getTime())) return { at, ok: m[2] === 'OK' };
  }
  return null;
}

/** Cuántos errores (nivel 50 o más) hay desde `since` en las líneas de log, y el más reciente. */
export function countErrors(
  lines: string[],
  since: number,
): { count: number; last: number | null } {
  let count = 0;
  let last: number | null = null;
  for (const line of lines) {
    let entry: { level?: unknown; time?: unknown };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    if (typeof entry.level !== 'number' || entry.level < 50) continue;
    const at = typeof entry.time === 'string' ? Date.parse(entry.time) : Number.NaN;
    if (!Number.isFinite(at) || at < since) continue;
    count += 1;
    if (last === null || at > last) last = at;
  }
  return { count, last };
}

@Injectable()
export class SystemStatusService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  status(now = new Date()): SystemStatus {
    return {
      generatedAt: now.toISOString(),
      staleAfterHours: STALE_BACKUP_HOURS,
      verificationStaleAfterDays: STALE_VERIFICATION_DAYS,
      backup: this.backup(now),
      verification: this.verification(now),
      errors: this.errors(now),
    };
  }

  private backup(now: Date): SystemStatus['backup'] {
    const dir = this.config.backupDir;
    if (!dir) return { state: 'unconfigured', lastAt: null, ageHours: null };
    let newest = 0;
    if (existsSync(dir)) {
      for (const name of readdirSync(dir)) {
        if (BACKUP_FILE.test(name)) newest = Math.max(newest, statSync(join(dir, name)).mtimeMs);
      }
    }
    if (newest === 0) return { state: 'missing', lastAt: null, ageHours: null };
    const ageHours = Math.floor(((now.getTime() - newest) / HOUR) * 10) / 10;
    return {
      state: ageHours > STALE_BACKUP_HOURS ? 'stale' : 'ok',
      lastAt: new Date(newest).toISOString(),
      ageHours,
    };
  }

  private verification(now: Date): SystemStatus['verification'] {
    const dir = this.config.backupDir;
    if (!dir) return { state: 'unconfigured', at: null };
    const file = join(dir, 'verificacion.log');
    if (!existsSync(file)) return { state: 'missing', at: null };
    const last = parseVerification(readFileSync(file, 'utf8'));
    if (!last) return { state: 'missing', at: null };
    // Un fallo no deja de serlo por viejo; «stale» es un OK que ya no dice nada de esta semana.
    const old = now.getTime() - last.at.getTime() > STALE_VERIFICATION_DAYS * 24 * HOUR;
    const state = !last.ok ? 'failed' : old ? 'stale' : 'ok';
    return { state, at: last.at.toISOString() };
  }

  private errors(now: Date): SystemStatus['errors'] {
    const dir = this.config.logDir;
    if (!dir) return { state: 'unconfigured', count24h: 0, lastAt: null };
    const since = now.getTime() - 24 * HOUR;
    const lines = existsSync(dir)
      ? readdirSync(dir)
          .filter((n) => API_LOG.test(n) && statSync(join(dir, n)).mtimeMs >= since)
          .flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n'))
      : [];
    const { count, last } = countErrors(lines, since);
    return {
      state: count > 0 ? 'attention' : 'ok',
      count24h: count,
      lastAt: last === null ? null : new Date(last).toISOString(),
    };
  }
}
