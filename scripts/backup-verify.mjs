// pnpm backup:verify: prueba de restauración de punta a punta (docs/respaldos.md). Respalda la base
// (sisrep_demo o SISREP_BACKUP_DB) en una carpeta temporal, la restaura en una base sisrep_restore_…,
// compara el conteo de cada tabla, los triggers, funciones e índices, y que el saldo siga siendo la
// suma del kardex; al final borra la base y la carpeta, falle o no. Sale con código 1 si algo difiere.
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BackupError,
  SOURCE_DB,
  adminUrl,
  connect,
  dropRestore,
  dump,
  log,
  megabytes,
  restoreInto,
  withClient,
  withDatabase,
} from './backup-core.mjs';
import { countDifferences } from './backup-lib.mjs';

/** Conteo exacto de cada tabla de public y drizzle (las migraciones aplicadas). */
async function tableCounts(client) {
  const { rows: tables } = await client.query(
    `select schemaname as s, tablename as t from pg_tables
     where schemaname in ('public', 'drizzle') order by 1, 2`,
  );
  const counts = {};
  for (const { s, t } of tables) {
    const { rows } = await client.query(
      `select count(*)::text as n from ${client.escapeIdentifier(s)}.${client.escapeIdentifier(t)}`,
    );
    counts[`${s}.${t}`] = rows[0].n;
  }
  return counts;
}

/** Filas (producto, sucursal, ubicación) donde el saldo no es la suma del kardex. */
async function balanceMismatches(client) {
  const { rows } = await client.query(`
    select count(*)::int as n from (
      select product_id, branch_id, location_id, sum(quantity) as moves
      from stock_movement group by 1, 2, 3
    ) m
    full join stock_balance b using (product_id, branch_id, location_id)
    where coalesce(m.moves, 0) <> coalesce(b.quantity, 0)`);
  return rows[0].n;
}

/** Triggers y funciones propias: sin ellos el kardex restaurado dejaría de ser inmutable. */
async function objectCounts(client) {
  const { rows } = await client.query(`
    select
      (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
       where not t.tgisinternal and n.nspname = 'public')::int as triggers,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public')::int as functions,
      (select count(*) from pg_indexes where schemaname = 'public')::int as indexes`);
  return rows[0];
}

const KEY_TABLES = [
  'public.product',
  'public.stock_movement',
  'public.stock_balance',
  'public.purchase',
  'public.sale',
  'public.audit_event',
  'drizzle.__drizzle_migrations',
];

async function verify() {
  const url = adminUrl();
  const workDir = mkdtempSync(join(tmpdir(), 'sisrep-respaldo-prueba-'));
  let restored = null;
  try {
    // Los conteos de origen salen de la misma instantánea que copia pg_dump (--snapshot): si alguien
    // usa la demo mientras tanto, la comparación sigue siendo exacta.
    const source = await connect(withDatabase(url, SOURCE_DB));
    let file;
    let sourceCounts;
    let sourceObjects;
    let sourceMismatches;
    try {
      await source.query('begin isolation level repeatable read read only');
      const { rows } = await source.query('select pg_export_snapshot() as s');
      file = await dump(url, SOURCE_DB, workDir, rows[0].s);
      sourceCounts = await tableCounts(source);
      sourceObjects = await objectCounts(source);
      sourceMismatches = await balanceMismatches(source);
      await source.query('commit');
    } finally {
      await source.end();
    }
    console.log(`1. Copia de ${SOURCE_DB}: ${megabytes(statSync(file).size)}.`);

    restored = await restoreInto(url, file);
    console.log(`2. Restaurada en ${restored}.`);

    const { counts, objects, mismatches } = await withClient(
      withDatabase(url, restored),
      async (c) => ({
        counts: await tableCounts(c),
        objects: await objectCounts(c),
        mismatches: await balanceMismatches(c),
      }),
    );

    const failures = [];
    const differences = countDifferences(sourceCounts, counts);
    for (const d of differences) {
      failures.push(
        `${d.table}: origen ${d.source ?? 'no existe'}, restaurada ${d.restored ?? 'no existe'}`,
      );
    }
    for (const key of ['triggers', 'functions', 'indexes']) {
      if (sourceObjects[key] !== objects[key]) {
        failures.push(`${key}: origen ${sourceObjects[key]}, restaurada ${objects[key]}`);
      }
    }
    if (sourceMismatches !== 0) {
      failures.push(
        `el origen ya tiene ${sourceMismatches} saldos distintos de la suma del kardex`,
      );
    }
    if (mismatches !== 0) {
      failures.push(`la restaurada tiene ${mismatches} saldos distintos de la suma del kardex`);
    }

    const tables = Object.keys(sourceCounts).length;
    console.log(`3. Conteos: ${tables} tablas comparadas, ${differences.length} distintas.`);
    for (const t of KEY_TABLES) {
      if (t in sourceCounts)
        console.log(
          `   ${t.padEnd(32)} ${sourceCounts[t].padStart(8)}  ${(counts[t] ?? '—').padStart(8)}`,
        );
    }
    console.log(
      `   triggers ${objects.triggers}, funciones ${objects.functions}, índices ${objects.indexes} (iguales al origen: ${failures.every((f) => !/^(triggers|functions|indexes)/.test(f)) ? 'sí' : 'no'})`,
    );
    console.log(`4. Saldo = suma del kardex en la restaurada: ${mismatches === 0 ? 'sí' : 'NO'}.`);

    if (failures.length > 0) {
      log(`PRUEBA FALLÓ ${failures.join('; ')}`);
      throw new BackupError(`La prueba de restauración falló:\n- ${failures.join('\n- ')}`);
    }
    log(`PRUEBA OK ${tables} tablas`);
    console.log('Prueba de restauración: OK.');
  } finally {
    if (restored) {
      await dropRestore(url, restored);
      console.log(`5. Base ${restored} borrada.`);
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

try {
  await verify();
} catch (error) {
  console.error(error instanceof BackupError ? error.message : error);
  process.exitCode = 1;
}
