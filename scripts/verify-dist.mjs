// Falla si algún build (apps/*/dist, packages/*/dist) contiene código de test.
// Se corre en CI después de `pnpm build`.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = [/(^|\/)testing\//, /\.test\.js$/, /\.int\.test\.js$/];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

const offenders = [];
for (const area of ['apps', 'packages']) {
  for (const pkg of readdirSync(area)) {
    const dist = join(area, pkg, 'dist');
    if (!existsSync(dist)) continue;
    for (const file of walk(dist)) {
      const rel = file.replaceAll('\\', '/');
      if (FORBIDDEN.some((re) => re.test(rel))) offenders.push(rel);
    }
  }
}

if (offenders.length > 0) {
  console.error(`Código de test dentro de dist/ (${offenders.length}):`);
  for (const f of offenders) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('dist/ sin código de test.');
