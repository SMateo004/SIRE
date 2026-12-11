import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testAppConfig } from '../../../testing/app-config.js';
import {
  countErrors,
  parseVerification,
  STALE_BACKUP_HOURS,
  STALE_VERIFICATION_DAYS,
  SystemStatusService,
} from './system-status.service.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const tmp = () => mkdtempSync(join(tmpdir(), 'sisrep-estado-'));
const service = (backupDir: string | null, logDir: string | null = null) =>
  new SystemStatusService(testAppConfig({ backupDir, logDir }));

function dump(dir: string, name: string, at: Date) {
  const file = join(dir, name);
  writeFileSync(file, 'x');
  utimesSync(file, at, at);
}

describe('estado del sistema: respaldo', () => {
  it('sin carpeta configurada no inventa un estado', () => {
    expect(service(null).status(NOW).backup).toEqual({
      state: 'unconfigured',
      lastAt: null,
      ageHours: null,
    });
  });

  it('una carpeta sin copias es «missing»', () => {
    expect(service(tmp()).status(NOW).backup.state).toBe('missing');
    expect(service(join(tmp(), 'no-existe')).status(NOW).backup.state).toBe('missing');
  });

  it('con una copia reciente está bien y da su edad', () => {
    const dir = tmp();
    dump(dir, 'sisrep_demo-20261205-090000.dump', hoursAgo(3));
    dump(dir, 'sisrep_demo-20261204-090000.dump', hoursAgo(27));
    dump(dir, 'notas.txt', hoursAgo(1));
    expect(service(dir).status(NOW).backup).toMatchObject({ state: 'ok', ageHours: 3 });
  });

  it(`pasa a «stale» justo después de ${STALE_BACKUP_HOURS} horas`, () => {
    const exactly = tmp();
    dump(exactly, 'sisrep_demo-20261204-000000.dump', hoursAgo(STALE_BACKUP_HOURS));
    expect(service(exactly).status(NOW).backup.state).toBe('ok');
    const over = tmp();
    dump(over, 'sisrep_demo-20261204-000000.dump', hoursAgo(STALE_BACKUP_HOURS + 0.5));
    expect(service(over).status(NOW).backup.state).toBe('stale');
  });
});

describe('estado del sistema: verificación', () => {
  it('lee la última línea que entiende, sin devolver su texto', () => {
    expect(
      parseVerification(
        [
          '2026-12-01T22:00:00-04:00 OK (código 0): Prueba de restauración: OK.',
          '2026-12-08T22:00:00-04:00 FALLA (código 1): D:/sisrep-respaldos/secreto',
          'basura',
          '',
        ].join('\n'),
      ),
    ).toEqual({ at: new Date('2026-12-08T22:00:00-04:00'), ok: false });
    expect(parseVerification('nada que entender\n')).toBeNull();
  });

  it('refleja ok, failed y missing', () => {
    const dir = tmp();
    expect(service(dir).status(NOW).verification.state).toBe('missing');
    writeFileSync(join(dir, 'verificacion.log'), '2026-12-05T10:00:00Z OK (código 0): bien\n');
    expect(service(dir).status(NOW).verification).toEqual({
      state: 'ok',
      at: '2026-12-05T10:00:00.000Z',
    });
    writeFileSync(join(dir, 'verificacion.log'), '2026-12-05T11:00:00Z FALLA (código 1): mal\n');
    expect(service(dir).status(NOW).verification.state).toBe('failed');
  });
});

describe('estado del sistema: antigüedad de la verificación', () => {
  const logged = (result: string, at: Date) => {
    const dir = tmp();
    writeFileSync(
      join(dir, 'verificacion.log'),
      `${at.toISOString()} ${result} (código 0): x
`,
    );
    return service(dir).status(NOW);
  };

  it(`un OK de más de ${STALE_VERIFICATION_DAYS} días es «stale»; justo en el límite sigue bien`, () => {
    expect(STALE_VERIFICATION_DAYS).toBe(8);
    expect(logged('OK', hoursAgo(8 * 24)).verification.state).toBe('ok');
    const old = logged('OK', hoursAgo(8 * 24 + 0.5));
    expect(old.verification).toEqual({ state: 'stale', at: hoursAgo(8 * 24 + 0.5).toISOString() });
    expect(old.verificationStaleAfterDays).toBe(8);
  });

  it('un fallo viejo sigue siendo un fallo', () => {
    expect(logged('FALLA', hoursAgo(30 * 24)).verification.state).toBe('failed');
  });
});

describe('estado del sistema: errores', () => {
  const line = (level: number, time: Date) =>
    JSON.stringify({ level, time: time.toISOString(), msg: 'x' });

  it('cuenta solo errores de las últimas 24 horas', () => {
    expect(
      countErrors(
        [
          line(30, hoursAgo(1)),
          line(50, hoursAgo(2)),
          line(60, hoursAgo(5)),
          line(50, hoursAgo(30)),
          'no json',
        ],
        NOW.getTime() - 24 * 3_600_000,
      ),
    ).toEqual({ count: 2, last: hoursAgo(2).getTime() });
  });

  it('lee los archivos de la carpeta de logs y no devuelve textos', () => {
    const logs = tmp();
    mkdirSync(logs, { recursive: true });
    const file = join(logs, 'api-2026-12-05.log');
    writeFileSync(file, `${line(50, hoursAgo(1))}\n${line(30, hoursAgo(1))}\n`);
    utimesSync(file, hoursAgo(1), hoursAgo(1));
    const result = service(null, logs).status(NOW).errors;
    expect(result).toEqual({ state: 'attention', count24h: 1, lastAt: hoursAgo(1).toISOString() });
    expect(service(null, null).status(NOW).errors.state).toBe('unconfigured');
  });

  it('la respuesta no trae rutas ni nombres de archivo', () => {
    const dir = tmp();
    dump(dir, 'sisrep_demo-20261205-090000.dump', hoursAgo(1));
    const text = JSON.stringify(service(dir, dir).status(NOW));
    expect(text).not.toContain(dir);
    expect(text).not.toMatch(/\.dump|\.log|sisrep_demo/);
  });
});
