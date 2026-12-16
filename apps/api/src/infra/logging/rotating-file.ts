import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Archivo de logs con rotación, sin servicios externos ni dependencias (docs/monitoreo.md):
// un archivo por día (api-AAAA-MM-DD.log) que además se parte al pasar de maxBytes
// (api-AAAA-MM-DD.1.log, .2.log…), y los de más de keepDays días se borran. Escribir un log nunca
// debe tumbar la API: si el disco falla, avisa una vez por stderr y sigue.
export interface RotatingFileOptions {
  dir: string;
  maxBytes?: number;
  keepDays?: number;
  now?: () => Date;
}

const DAY_FILE = /^api-(\d{4}-\d{2}-\d{2})(?:\.\d+)?\.log$/;

export const dayStamp = (date: Date): string => date.toISOString().slice(0, 10);

/** Qué archivos de `names` pasaron de `keepDays` días respecto de `today` (AAAA-MM-DD, UTC). */
export function expiredLogs(names: string[], today: string, keepDays: number): string[] {
  const limit = Date.parse(`${today}T00:00:00Z`) - keepDays * 86_400_000;
  return names.filter((name) => {
    const day = DAY_FILE.exec(name)?.[1];
    return day !== undefined && Date.parse(`${day}T00:00:00Z`) < limit;
  });
}

export class RotatingFile {
  private readonly dir: string;
  private readonly maxBytes: number;
  private readonly keepDays: number;
  private readonly now: () => Date;
  private day = '';
  private size = 0;
  private warned = false;

  constructor(options: RotatingFileOptions) {
    this.dir = options.dir;
    this.maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
    this.keepDays = options.keepDays ?? 14;
    this.now = options.now ?? (() => new Date());
  }

  private file(day: string): string {
    return join(this.dir, `api-${day}.log`);
  }

  private startDay(day: string): void {
    mkdirSync(this.dir, { recursive: true });
    this.day = day;
    try {
      this.size = statSync(this.file(day)).size;
    } catch {
      this.size = 0;
    }
    for (const name of expiredLogs(readdirSync(this.dir), day, this.keepDays)) {
      rmSync(join(this.dir, name), { force: true });
    }
  }

  private rotateBySize(): void {
    const taken = readdirSync(this.dir).filter((n) => n.startsWith(`api-${this.day}.`));
    renameSync(this.file(this.day), join(this.dir, `api-${this.day}.${taken.length}.log`));
    this.size = 0;
  }

  /** Interfaz de flujo que pino espera. */
  write(chunk: string | Uint8Array): void {
    try {
      const day = dayStamp(this.now());
      if (day !== this.day) this.startDay(day);
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      if (this.size > 0 && this.size + Buffer.byteLength(text) > this.maxBytes) this.rotateBySize();
      appendFileSync(this.file(day), text);
      this.size += Buffer.byteLength(text);
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        process.stderr.write(
          `No se pudo escribir el log en ${this.dir}: ${(error as Error).message}\n`,
        );
      }
    }
  }
}
