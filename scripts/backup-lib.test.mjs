// pnpm test:scripts: lo de scripts/backup-lib.mjs que no necesita una base.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  assertDatabaseName,
  backupFileName,
  backupsOf,
  countDifferences,
  driveRoot,
  neededBytes,
  pgBinDir,
  spaceProblem,
  toPrune,
} from './backup-lib.mjs';

test('el nombre lleva la base y la fecha local, y ordena como el tiempo', () => {
  const name = backupFileName('sisrep_demo', new Date(2026, 11, 2, 9, 5, 7));
  assert.equal(name, 'sisrep_demo-20261202-090507.dump');
  assert.ok(name < backupFileName('sisrep_demo', new Date(2026, 11, 2, 21, 0, 0)));
});

test('retención: conserva las N más nuevas de esa base y no toca otros archivos', () => {
  const files = [
    'sisrep_demo-20261201-210000.dump',
    'sisrep_demo-20261203-210000.dump',
    'sisrep_demo-20261202-210000.dump',
    'sisrep_demo-20261130-210000.dump',
    'sisrep_demo-20261204-210000.dump.partial',
    'otra_base-20261101-210000.dump',
    'sisrep_demo_2-20261101-210000.dump',
    'respaldos.log',
    'notas.txt',
  ];
  assert.deepEqual(toPrune(files, 'sisrep_demo', 2), [
    'sisrep_demo-20261201-210000.dump',
    'sisrep_demo-20261130-210000.dump',
  ]);
  assert.deepEqual(toPrune(files, 'sisrep_demo', 10), []);
  assert.equal(backupsOf(files, 'sisrep_demo')[0], 'sisrep_demo-20261203-210000.dump');
});

test('retención: N debe ser un entero de 1 en adelante (0 borraría todo)', () => {
  for (const keep of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => toPrune([], 'sisrep_demo', keep), /SISREP_BACKUP_KEEP/);
  }
});

test('solo nombres de base simples', () => {
  assert.equal(assertDatabaseName('sisrep_restore_20261202_1'), 'sisrep_restore_20261202_1');
  for (const bad of ['Sisrep', 'a;drop', 'a"b', '', '1abc', 'x'.repeat(64)]) {
    assert.throws(() => assertDatabaseName(bad));
  }
});

test('pg_dump: PG_BIN manda; si no, la versión del servidor; si no está, el PATH', () => {
  assert.equal(pgBinDir(16, { PG_BIN: 'D:\\pg\\bin' }), 'D:\\pg\\bin');
  const pf = 'C:\\PF';
  const seen = [];
  const found = pgBinDir(16, { ProgramFiles: pf }, (p) => (seen.push(p), true));
  assert.equal(found, join(pf, 'PostgreSQL', '16', 'bin'));
  assert.match(seen[0], /PostgreSQL[\\/]16[\\/]bin[\\/]pg_dump/);
  assert.equal(
    pgBinDir(16, { ProgramFiles: pf }, () => false),
    null,
  );
});

test('diferencias de conteo, también tablas que faltan de un lado', () => {
  assert.deepEqual(countDifferences({ a: '1', b: '2' }, { a: '1', b: '2' }), []);
  assert.deepEqual(countDifferences({ a: '1', b: '2' }, { a: '1', b: '3', c: '0' }), [
    { table: 'b', source: '2', restored: '3' },
    { table: 'c', source: null, restored: '0' },
  ]);
});

const MB = 1024 * 1024;

test('espacio: con lugar de sobra no hay problema', () => {
  const needed = neededBytes(500 * MB, 300 * MB);
  assert.equal(needed, 700 * MB);
  assert.equal(
    spaceProblem({ dir: 'D:\\r', driveExists: true, freeBytes: 5000 * MB, needed }),
    null,
  );
});

test('espacio: con D: lleno dice cuánto hay, cuánto hace falta y qué hacer', () => {
  const message = spaceProblem({
    dir: 'D:\\sisrep-respaldos',
    driveExists: true,
    freeBytes: 100 * MB,
    needed: neededBytes(500 * MB),
  });
  assert.match(message, /No hay espacio para el respaldo en D:\\sisrep-respaldos/);
  assert.match(message, /libres 100 MB, se necesitan al menos 700 MB/);
  assert.match(message, /SISREP_BACKUP_DIR/);
  assert.match(message, /No se hizo la copia/);
});

test('espacio: una unidad que no existe y un espacio que no se puede medir también fallan', () => {
  assert.match(
    spaceProblem({ dir: 'D:\\r', driveExists: false, freeBytes: null, needed: 1 }),
    /no existe o no está conectada/,
  );
  assert.match(
    spaceProblem({ dir: 'D:\\r', driveExists: true, freeBytes: null, needed: 1 }),
    /No se pudo medir/,
  );
});

test('la raíz de la unidad sale de la ruta', () => {
  assert.equal(driveRoot('D:\\sisrep-respaldos'), 'D:\\');
  assert.equal(driveRoot('d:/x/y'), 'd:\\');
  assert.equal(driveRoot('/var/respaldos'), '/');
});
