import { catalogSearchQuery, catalogSearchResponse, PERMISSION_KEYS } from '@sisrep/shared';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildCatalogSearchContract } from './catalog-search.contract.js';

const contractFile = fileURLToPath(
  new URL('../../../../../docs/api/buscador.openapi.json', import.meta.url),
);

const item = {
  id: '018f0000-0000-7000-8000-000000000001',
  sku: 'REP-0000001',
  name: 'Filtro de aceite',
  brand: null,
  category: null,
  status: 'ACTIVE',
  priceStatus: 'PRICE_PENDING',
  price: null,
  matchedCode: null,
  compatibility: { status: 'NOT_EVALUATED', notes: null },
  stock: [],
  hasEquivalents: false,
  attributes: {},
  createdAt: '2026-11-30T14:05:00.000Z',
  createdBy: null,
  match: 'EXACT',
};
const response = (view: string, items: object[]) => ({
  view,
  items,
  query: { raw: 'filtro', mode: 'TEXT', normalizedCode: null, detectedVehicle: null },
  facets: { brands: [], categories: [], attributes: [] },
  nextCursor: null,
});

describe('contrato del buscador', () => {
  it('el archivo publicado coincide con los esquemas', () => {
    const contract = buildCatalogSearchContract();
    // UPDATE_CONTRACT=1 lo regenera; después, pnpm format.
    if (process.env['UPDATE_CONTRACT'] === '1') {
      writeFileSync(contractFile, `${JSON.stringify(contract, null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(contractFile, 'utf8'))).toEqual(contract);
  });

  it('BASIC rechaza costo y margen; WITH_COST los acepta', () => {
    const cost = { realCost: '100.000000', margin: '0.2000' };
    expect(catalogSearchResponse.safeParse(response('BASIC', [item])).success).toBe(true);
    expect(catalogSearchResponse.safeParse(response('BASIC', [{ ...item, ...cost }])).success).toBe(
      false,
    );
    expect(
      catalogSearchResponse.safeParse(response('WITH_COST', [{ ...item, ...cost }])).success,
    ).toBe(true);
  });

  it('el dinero viaja como string, no como número', () => {
    const invalid = response('BASIC', [{ ...item, price: 10.5 }]);
    expect(catalogSearchResponse.safeParse(invalid).success).toBe(false);
  });

  it('la consulta exige q y limita limit y year', () => {
    expect(catalogSearchQuery.safeParse({}).success).toBe(false);
    expect(catalogSearchQuery.safeParse({ q: 'x', limit: '51' }).success).toBe(false);
    expect(catalogSearchQuery.safeParse({ q: 'x', year: '1850' }).success).toBe(false);
    expect(catalogSearchQuery.parse({ q: ' x ', limit: '20', year: '2010' })).toEqual({
      q: 'x',
      limit: 20,
      year: 2010,
    });
  });

  it('los permisos citados existen en el catálogo', () => {
    expect(PERMISSION_KEYS).toContain('producto.ver');
    expect(PERMISSION_KEYS).toContain('producto.ver_costo');
  });
});
