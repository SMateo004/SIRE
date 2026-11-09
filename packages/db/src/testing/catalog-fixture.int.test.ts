import { describe, expect, it } from 'vitest';
import { generateCatalog } from './catalog-fixture.js';

describe('datos ficticios del catálogo', () => {
  const fixture = generateCatalog(5000);

  it('son 5.000 productos con SKU único y deterministas', () => {
    expect(fixture.products).toHaveLength(5000);
    expect(new Set(fixture.products.map((p) => p.sku)).size).toBe(5000);
    expect(generateCatalog(5000).codes).toEqual(fixture.codes);
  });

  it('cada producto tiene código OEM y de proveedor', () => {
    for (const type of ['OEM', 'SUPPLIER']) {
      const owners = new Set(fixture.codes.filter((c) => c.type === type).map((c) => c.productId));
      expect(owners.size).toBe(5000);
    }
  });

  it('incluye OEM compartidos entre marcas y equivalencias canónicas', () => {
    expect(fixture.sharedOemCount).toBeGreaterThan(100);
    expect(fixture.equivalences.every((e) => e.a < e.b)).toBe(true);
  });
});
