// pnpm test:scripts: lo de scripts/estado-lib.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAge, formatBytes, judge, summarizeErrors } from './estado-lib.mjs';

test('edad y tamaños se leen en español', () => {
  assert.equal(formatAge(30 * 1000), 'hace menos de un minuto');
  assert.equal(formatAge(3 * 3600 * 1000 + 20 * 60000), 'hace 3 h 20 min');
  assert.equal(formatAge(5 * 24 * 3600 * 1000), 'hace 5 días');
  assert.equal(formatBytes(265750), '260 KB');
  assert.equal(formatBytes(1.5 * 1024 ** 3), '1,5 GB');
});

const hour = (h) => new Date(Date.UTC(2026, 11, 5, h)).toISOString();
const line = (level, time, msg, extra = {}) => JSON.stringify({ level, time, msg, ...extra });

test('cuenta solo errores recientes y agrupa por mensaje, sin datos de la petición', () => {
  const since = Date.parse(hour(0));
  const lines = [
    line(30, hour(5), 'request completed'),
    line(50, hour(6), 'Error interno', { requestId: 'a', password: 'x' }),
    line(50, hour(7), 'Error interno'),
    line(60, hour(8), 'Base caída'),
    line(50, '2026-12-04T10:00:00.000Z', 'Error viejo'),
    'esto no es json',
    '',
  ];
  const result = summarizeErrors(lines, since);
  assert.equal(result.total, 3);
  assert.deepEqual(result.common, [
    { message: 'Error interno', count: 2 },
    { message: 'Base caída', count: 1 },
  ]);
  assert.equal(result.last, Date.parse(hour(8)));
  assert.doesNotMatch(JSON.stringify(result), /requestId|password/);
});

test('el juicio marca respaldo viejo, migraciones que faltan, errores y poco espacio', () => {
  const bien = {
    backupAgeMs: 3600000,
    migrationsApplied: 32,
    migrationsExpected: 32,
    errors24h: 0,
    freeBytes: 50 * 1024 ** 3,
  };
  assert.deepEqual(judge(bien), []);
  assert.equal(judge({ ...bien, backupAgeMs: null }).length, 1);
  assert.match(judge({ ...bien, backupAgeMs: 40 * 3600000 })[0], /36 horas/);
  assert.match(judge({ ...bien, migrationsApplied: 27 })[0], /27 de 32/);
  assert.match(judge({ ...bien, errors24h: 2 })[0], /2 errores/);
  assert.match(judge({ ...bien, freeBytes: 1024 ** 3 })[0], /5 GB/);
});
