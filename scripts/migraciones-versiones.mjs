// Migra desde cero y desde una base con las primeras 27 migraciones (0000 a 0026) contra el
// PostgreSQL de la URL, y deja en <salida> el esquema (pg_dump -s) de cada camino, para compararlo
// entre versiones del servidor (16 y 17). Solo servidores locales; la URL se lee de un archivo.
//
//   node scripts/migraciones-versiones.mjs <archivo con la URL> <carpeta de salida> <pg_dump>
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { migrationsFolder } from '../packages/db/dist/migrate.js';
import {
  createLocalTestDatabase,
  localAdminUrl,
} from '../packages/db/src/testing/local-postgres.ts';

// drizzle-orm y pg son dependencias de packages/db, no de la raíz.
const require = createRequire(new URL('../packages/db/package.json', import.meta.url));
const { drizzle } = require('drizzle-orm/node-postgres');
const { migrate } = require('drizzle-orm/node-postgres/migrator');
const pg = require('pg');

const [urlFile, outDir, pgDump] = process.argv.slice(2);
if (!urlFile || !outDir || !pgDump) {
  console.error('Uso: node scripts/migraciones-versiones.mjs <archivo URL> <salida> <pg_dump>');
  process.exit(2);
}
const adminUrl = localAdminUrl({
  ...process.env,
  DATABASE_URL: readFileSync(urlFile, 'utf8').trim(),
});
mkdirSync(outDir, { recursive: true });

async function migrateWith(url, folder) {
  const pool = new pg.Pool({ connectionString: url });
  try {
    await migrate(drizzle(pool), { migrationsFolder: folder });
  } finally {
    await pool.end();
  }
}
function dump(url, file) {
  const r = spawnSync(pgDump, ['--schema-only', '--no-owner', '--no-privileges', '-d', url], {
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`pg_dump falló: ${r.stderr.split('\n')[0]}`);
  // Quita lo que cambia entre versiones sin ser del esquema (SET, comentarios de versión).
  const text = r.stdout
    .split('\n')
    .filter((l) => !/^(SET |SELECT pg_catalog|-- Dumped|\\(un)?restrict)/.test(l))
    .join('\n');
  writeFileSync(join(outDir, file), text);
}

const first27 = mkdtempSync(join(tmpdir(), 'mig27-'));
cpSync(migrationsFolder, first27, { recursive: true });
const journalPath = join(first27, 'meta', '_journal.json');
const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
journal.entries = journal.entries.slice(0, 27);
writeFileSync(journalPath, JSON.stringify(journal));

const server = new pg.Client({ connectionString: adminUrl });
await server.connect();
const version = (await server.query('show server_version')).rows[0].server_version;
const icu = (
  await server.query("select count(*)::int n from pg_collation where collname = 'und-x-icu'")
).rows[0].n;
await server.end();
console.log(`Servidor ${version}; collation und-x-icu: ${icu ? 'sí' : 'NO'}`);

for (const [label, from27] of [
  ['desde-cero', false],
  ['desde-27', true],
]) {
  const db = await createLocalTestDatabase(adminUrl);
  try {
    const url = db.url('app_owner');
    if (from27) {
      await migrateWith(url, first27);
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      const n = (await c.query('select count(*)::int n from drizzle.__drizzle_migrations')).rows[0]
        .n;
      console.log(`${label}: ${n} migraciones aplicadas antes de la actualización`);
      await c.end();
    }
    await migrateWith(url, migrationsFolder);
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    const total = (await c.query('select count(*)::int n from drizzle.__drizzle_migrations'))
      .rows[0].n;
    const values = (
      await c.query(
        "select string_agg(enumlabel, ',' order by enumsortorder) v from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='stock_movement_type'",
      )
    ).rows[0].v;
    await c.end();
    console.log(`${label}: ${total} migraciones; stock_movement_type = ${values}`);
    dump(url, `${label}.sql`);
  } finally {
    await db.stop();
  }
}
