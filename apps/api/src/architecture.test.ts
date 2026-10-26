import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ADR-001: cada módulo y cada pieza de infraestructura expone su API pública solo desde index.ts.
// La regla de ESLint impide importar otra cosa; este test impide que falte el index.
const src = fileURLToPath(new URL('.', import.meta.url));

describe.each(['modules', 'infra'])('%s/*', (area) => {
  const dirs = readdirSync(`${src}/${area}`, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  it('existe al menos uno', () => {
    expect(dirs.length).toBeGreaterThan(0);
  });

  it.each(dirs)('%s tiene index.ts', (dir) => {
    expect(existsSync(`${src}/${area}/${dir}/index.ts`)).toBe(true);
  });
});
