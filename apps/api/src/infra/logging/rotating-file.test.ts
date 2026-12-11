import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expiredLogs, RotatingFile } from './rotating-file.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'sisrep-log-'));
const at = (iso: string) => () => new Date(iso);

describe('RotatingFile', () => {
  it('escribe en un archivo por día', () => {
    const dir = tmp();
    let now = '2026-12-05T10:00:00Z';
    const file = new RotatingFile({ dir, now: () => new Date(now) });
    file.write('{"a":1}\n');
    file.write('{"a":2}\n');
    now = '2026-12-06T00:00:01Z';
    file.write('{"a":3}\n');
    expect(readdirSync(dir).sort()).toEqual(['api-2026-12-05.log', 'api-2026-12-06.log']);
    expect(readFileSync(join(dir, 'api-2026-12-05.log'), 'utf8')).toBe('{"a":1}\n{"a":2}\n');
  });

  it('parte el archivo del día al pasar del tamaño máximo y no pierde líneas', () => {
    const dir = tmp();
    const file = new RotatingFile({ dir, maxBytes: 20, now: at('2026-12-05T10:00:00Z') });
    const lines = ['{"n":"aaaaaaaa"}\n', '{"n":"bbbbbbbb"}\n', '{"n":"cccccccc"}\n'];
    for (const line of lines) file.write(line);
    expect(readdirSync(dir).sort()).toEqual([
      'api-2026-12-05.1.log',
      'api-2026-12-05.2.log',
      'api-2026-12-05.log',
    ]);
    const all = readdirSync(dir)
      .map((n) => readFileSync(join(dir, n), 'utf8'))
      .join('');
    for (const line of lines) expect(all).toContain(line);
  });

  it('borra los de más de keepDays días y deja los demás y los archivos ajenos', () => {
    const dir = tmp();
    for (const name of [
      'api-2026-11-01.log',
      'api-2026-11-22.log',
      'api-2026-11-22.1.log',
      'api-2026-12-04.log',
      'notas.txt',
    ]) {
      writeFileSync(join(dir, name), 'x\n');
      utimesSync(join(dir, name), new Date(), new Date());
    }
    new RotatingFile({ dir, keepDays: 14, now: at('2026-12-05T10:00:00Z') }).write('hoy\n');
    expect(readdirSync(dir).sort()).toEqual([
      'api-2026-11-22.1.log',
      'api-2026-11-22.log',
      'api-2026-12-04.log',
      'api-2026-12-05.log',
      'notas.txt',
    ]);
  });

  it('expiredLogs solo mira archivos api-AAAA-MM-DD', () => {
    expect(
      expiredLogs(
        ['api-2026-01-01.log', 'otro-2026-01-01.log', 'api-2026-12-01.log'],
        '2026-12-05',
        14,
      ),
    ).toEqual(['api-2026-01-01.log']);
  });

  it('un disco que falla no tumba a la API: avisa una vez y sigue', () => {
    const dir = join(tmp(), 'archivo-no-carpeta');
    writeFileSync(dir, 'soy un archivo');
    const file = new RotatingFile({ dir });
    expect(() => {
      file.write('a\n');
      file.write('b\n');
    }).not.toThrow();
  });
});
