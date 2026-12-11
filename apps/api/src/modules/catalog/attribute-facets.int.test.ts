// Atributos definidos por el admin (OLEADA 3): las facetas del buscador salen de los atributos
// filtrables, cuentan solo las coincidencias exactas y se pueden usar como filtro sin tocar código.
// La lectura de definiciones para dibujar los campos del producto la tiene quien ve productos.
import { describe, expect, it } from 'vitest';
import { useIdorFixture, SC1 } from '../../testing/idor-fixture.js';

interface Facet {
  key: string;
  label: string;
  values: { value: string | number | boolean; count: number }[];
}

describe('atributos: facetas y filtros del buscador', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  const stamp = Math.random().toString(36).slice(2, 8);
  const key = (name: string) => `${name}_${stamp}`;

  const attribute = async (body: Record<string, unknown>) => {
    const res = await f.request('POST', '/api/v1/atributos', admin, {
      unitLabel: null,
      options: null,
      required: false,
      filterable: false,
      categoryIds: [],
      ...body,
    });
    expect(res.statusCode, res.body).toBe(201);
  };
  const product = async (name: string, attributes: Record<string, unknown>) => {
    const res = await f.request('POST', '/api/v1/productos', admin, {
      name,
      attributes,
      locations: [{ branchId: SC1.id, location: 'A-1' }],
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  const search = async (token: string, query: string) => {
    const res = await f.request('GET', `/api/v1/catalog/search?${query}`, token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<{ items: { id: string }[]; facets: { attributes: Facet[] } }>();
  };
  const name = `Disco Lumina ${stamp}`;
  const q = `q=${encodeURIComponent(name)}`;
  const ids: string[] = [];

  it('prepara atributos y productos', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    await attribute({
      key: key('material'),
      label: 'Material',
      dataType: 'LIST',
      options: ['Acero', 'Aluminio'],
      filterable: true,
    });
    await attribute({
      key: key('original'),
      label: 'Original',
      dataType: 'BOOLEAN',
      filterable: true,
    });
    await attribute({ key: key('rosca'), label: 'Rosca', dataType: 'NUMBER', filterable: false });
    ids.push(
      await product(name, {
        [key('material')]: 'Acero',
        [key('original')]: true,
        [key('rosca')]: 12,
      }),
      await product(`${name} B`, { [key('material')]: 'Aluminio', [key('original')]: false }),
      await product(`${name} C`, { [key('material')]: 'Acero' }),
    );
  });

  it('las facetas traen solo los atributos filtrables, con cuántos productos tiene cada valor', async () => {
    const { facets } = await search(admin, q);
    const keys = facets.attributes.map((a) => a.key);
    expect(keys).toContain(key('material'));
    expect(keys).toContain(key('original'));
    expect(keys).not.toContain(key('rosca'));
    const material = facets.attributes.find((a) => a.key === key('material'))!;
    expect(material.label).toBe('Material');
    expect(material.values).toEqual([
      { value: 'Acero', count: 2 },
      { value: 'Aluminio', count: 1 },
    ]);
    const original = facets.attributes.find((a) => a.key === key('original'))!;
    expect(new Set(original.values.map((v) => `${String(v.value)}:${v.count}`))).toEqual(
      new Set(['true:1', 'false:1']),
    );
  });

  it('facets=none da solo los resultados y facets=only solo las facetas, iguales a las de la petición completa', async () => {
    const together = await search(admin, q);
    const results = await search(admin, `${q}&facets=none`);
    const facets = await search(admin, `${q}&facets=only`);
    expect(results.items.map((i) => i.id)).toEqual(together.items.map((i) => i.id));
    expect(results.facets).toEqual({ brands: [], categories: [], attributes: [] });
    expect(facets.items).toEqual([]);
    expect(facets.facets).toEqual(together.facets);
    expect(facets.facets.attributes.length).toBeGreaterThan(0);
    // Un valor que no existe en el contrato se rechaza.
    const bad = await f.request('GET', `/api/v1/catalog/search?${q}&facets=todo`, admin);
    expect(bad.statusCode).toBe(422);
  });

  it('filtrar por un valor deja solo esos productos y las facetas se recalculan', async () => {
    const steel = await search(admin, `${q}&attr=${key('material')}:Acero`);
    expect(new Set(steel.items.map((i) => i.id))).toEqual(new Set([ids[0], ids[2]]));
    const material = steel.facets.attributes.find((a) => a.key === key('material'))!;
    expect(material.values).toEqual([{ value: 'Acero', count: 2 }]);
    const both = await search(
      admin,
      `${q}&attr=${key('material')}:Acero&attr=${key('original')}:true`,
    );
    expect(both.items.map((i) => i.id)).toEqual([ids[0]]);
    const none = await search(
      admin,
      `${q}&attr=${key('material')}:Aluminio&attr=${key('original')}:true`,
    );
    expect(none.items).toEqual([]);
  });

  it('un atributo que ya no es filtrable deja de salir en las facetas, sin deploy', async () => {
    const list = await f.request('GET', '/api/v1/atributos', admin);
    const original = list
      .json<{ id: string; key: string }[]>()
      .find((a) => a.key === key('original'))!;
    const res = await f.request('PUT', `/api/v1/atributos/${original.id}`, admin, {
      label: 'Original',
      unitLabel: null,
      options: null,
      required: false,
      filterable: false,
      categoryIds: [],
      reason: 'Ya no se filtra',
    });
    expect(res.statusCode, res.body).toBe(200);
    const { facets } = await search(admin, q);
    expect(facets.attributes.map((a) => a.key)).not.toContain(key('original'));
  });

  it('quien ve productos lee las definiciones; la administración sigue siendo del admin', async () => {
    const defs = await f.request('GET', '/api/v1/atributos/definiciones', seller);
    expect(defs.statusCode, defs.body).toBe(200);
    expect(defs.json<{ key: string }[]>().map((a) => a.key)).toContain(key('material'));
    expect((await f.request('GET', '/api/v1/atributos', seller)).statusCode).toBe(403);
    expect(
      (
        await f.request('POST', '/api/v1/atributos', seller, {
          key: key('x'),
          label: 'X',
          dataType: 'TEXT',
          unitLabel: null,
          options: null,
          required: false,
          filterable: false,
          categoryIds: [],
        })
      ).statusCode,
    ).toBe(403);
  });
});
