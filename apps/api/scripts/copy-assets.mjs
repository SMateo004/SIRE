// tsc no copia archivos que no son TypeScript. Copia a dist los datos que la API lee en tiempo de
// ejecución (por ahora, la lista de contraseñas comunes de ADR-024), con la misma ruta relativa.
import { cpSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (path.endsWith('.txt')) cpSync(path, join(DIST, relative(SRC, path)));
  }
}
walk(SRC);
