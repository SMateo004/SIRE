import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// La pantalla de importación ofrece la plantilla desde apps/web/public. Tiene que ser la misma que
// docs/plantillas, que es la que validan los tests del lector (IMP-05).
describe('plantilla descargable', () => {
  it('apps/web/public/plantilla-productos.xlsx es la de docs/plantillas', () => {
    const read = (path: string) => readFileSync(new URL(`../../../../../${path}`, import.meta.url));
    expect(
      read('apps/web/public/plantilla-productos.xlsx').equals(
        read('docs/plantillas/plantilla-productos.xlsx'),
      ),
    ).toBe(true);
  });
});
