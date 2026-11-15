// `pnpm lint` tiene que pasar con las carpetas que deja un E2E que falla: el informe HTML y las
// trazas de Playwright (W-39) traen JavaScript minificado que no cumple las reglas del repo. Este
// script las genera con un archivo así, corre el mismo `eslint .` que `pnpm lint` y las borra.
// CI lo usa en lugar de `pnpm lint`. Si una carpeta ya existe, no la toca: escribe en una subcarpeta
// propia y borra solo esa; si no existía, la borra entera.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const sample = join(`lint-ignore-check-${randomBytes(4).toString('hex')}`, 'asset.js');
// Como los assets del visor de trazas: globales del navegador sin declarar y expresiones sueltas.
const minified = 'define(["exports"],function(e){e&&document.title;var t;if(t=self){}});\n';

const created = ['apps/web/playwright-report', 'apps/web/test-results'].map((dir) => {
  const file = join(root, dir, sample);
  const existed = existsSync(join(root, dir));
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, minified);
  return existed ? join(file, '..') : join(root, dir);
});

let status;
try {
  const eslint = spawnSync(
    process.execPath,
    [join(root, 'node_modules/eslint/bin/eslint.js'), '.'],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
  status = eslint.status ?? 1;
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}
if (status !== 0) console.error('pnpm lint falla con las carpetas de informes de Playwright.');
process.exit(status);
