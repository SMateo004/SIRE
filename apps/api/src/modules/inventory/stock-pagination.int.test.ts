// GET /stock sin producto, paginado por cursor [SUPUESTO IC-18], contra la API real y PostgreSQL.
// Orden total: nombre del producto, id del producto, nombre de la sucursal, id de la sucursal. Ninguna
// fila se repite ni se pierde entre páginas, también con dos productos del mismo nombre.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface StockItem {
  productId: string;
  productName: string;
  sku: string;
  quantity: string;
  branchId: string;
  branchName: string;
  location: string;
}
interface StockPage {
  items: StockItem[];
  nextCursor: string | null;
}
interface ErrorBody {
  error: { code: string };
}

describe('GET /stock sin producto, paginado', () => {
  const f = useIdorFixture();
  let admin: string;
  let sc1Only: string;
  const mine = new Set<string>();

  /** Todas las páginas, con el tamaño dado; devuelve las filas de los productos de esta prueba. */
  const allPages = async (token: string, query: string) => {
    const rows: StockItem[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/api/v1/stock?${query}${cursor ? `&cursor=${cursor}` : ''}`;
      const res = await f.request('GET', url, token);
      expect(res.statusCode, res.body).toBe(200);
      const page = res.json<StockPage>();
      rows.push(...page.items);
      cursor = page.nextCursor;
      pages += 1;
      expect(pages).toBeLessThan(50);
    } while (cursor);
    return { rows: rows.filter((r) => mine.has(r.productId)), pages, all: rows };
  };

  it('prepara 7 productos (dos con el mismo nombre) en SC1, y 3 de ellos también en SC2', async () => {
    admin = await f.adminToken();
    const names = ['PAG Bomba', 'PAG Bomba', 'PAG Correa', 'PAG Disco', 'PAG Embrague', 'PAG Faro'];
    names.push('PAG Guía');
    for (const [i, name] of names.entries()) {
      const locations: { branchId: string; location: string }[] = [
        { branchId: SC1.id, location: `P-${i}` },
      ];
      if (i < 3) locations.push({ branchId: SC2.id, location: `Q-${i}` });
      const res = await f.request('POST', '/api/v1/productos', admin, { name, locations });
      expect(res.statusCode, res.body).toBe(201);
      mine.add(res.json<{ id: string }>().id);
    }
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Stock de SC1', 'BRANCH') returning id",
      [ORG],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'stock.ver')", [
      role!.id,
    ]);
    sc1Only = (await f.login((await f.createUser(role!.id, SC1.id)).username)).token;
  });

  it('de a 3: todas las filas una sola vez, en orden total, y la última página sin cursor', async () => {
    const { rows, all, pages } = await allPages(admin, 'limit=3');
    expect(rows).toHaveLength(10);
    expect(new Set(all.map((r) => `${r.productId}|${r.branchId}`)).size).toBe(all.length);
    // Se pide una fila de más para saber si hay otra página: nunca termina en una página vacía.
    expect(pages).toBe(Math.ceil(all.length / 3));
    const key = (r: StockItem) => [r.productName, r.productId, r.branchName, r.branchId];
    const sorted = [...all].sort((a, b) => {
      const [x, y] = [key(a), key(b)];
      for (let i = 0; i < 4; i++) {
        const c = x[i]! < y[i]! ? -1 : x[i]! > y[i]! ? 1 : 0;
        if (c !== 0) return c;
      }
      return 0;
    });
    // El orden de la base coincide con el de JavaScript en estos nombres (sin mayúsculas mezcladas).
    expect(all.map((r) => `${r.productId}|${r.branchId}`)).toEqual(
      sorted.map((r) => `${r.productId}|${r.branchId}`),
    );
    // Los dos "PAG Bomba" quedan separados por id, y cada uno con sus dos sucursales.
    const bombas = rows.filter((r) => r.productName === 'PAG Bomba');
    expect(bombas).toHaveLength(4);
  });

  it('sin limit: páginas de 100; con una sucursal, solo sus filas', async () => {
    const first = await f.request('GET', '/api/v1/stock', admin);
    expect(first.json<StockPage>().items.length).toBeLessThanOrEqual(100);
    const { rows } = await allPages(admin, `branchId=${SC2.id}&limit=2`);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.branchId === SC2.id)).toBe(true);
  });

  it('el permiso por sucursal se respeta en todas las páginas', async () => {
    const { rows } = await allPages(sc1Only, 'limit=2');
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.branchId === SC1.id)).toBe(true);
  });

  it('con producto no hay paginación: todas sus sucursales y nextCursor null', async () => {
    const [productId] = [...mine];
    const res = await f.request('GET', `/api/v1/stock?productId=${productId}`, admin);
    expect(res.json<StockPage>()).toMatchObject({ nextCursor: null });
    expect(res.json<StockPage>().items).toHaveLength(2);
  });

  it('filtros en el servidor: texto en nombre o código, ubicación por prefijo y solo con stock', async () => {
    const ids = [...mine];
    const stockIn = async (productId: string, quantity: string) => {
      const res = await f.request('POST', '/api/v1/stock/ajustes', admin, {
        productId,
        branchId: SC1.id,
        quantity,
        reason: 'conteo inicial',
        unitCost: '10.00',
      });
      expect(res.statusCode, res.body).toBe(201);
    };
    await stockIn(ids[2]!, '5');
    await stockIn(ids[3]!, '12');
    await stockIn(ids[4]!, '1');

    // Sin importar tildes ni mayúsculas, palabra por palabra.
    const { rows: correa } = await allPages(admin, 'q=pag%20CORREA&limit=1');
    expect(correa.map((r) => r.productId)).toEqual([ids[2], ids[2]]);
    const { rows: guia } = await allPages(admin, 'q=guia');
    expect(guia.map((r) => r.productId)).toEqual([ids[6]]);
    // Por SKU, aunque se escriba con otros guiones o en minúsculas.
    const sku = guia[0]!.sku;
    const { rows: bySku } = await allPages(admin, `q=${encodeURIComponent(sku.toLowerCase())}`);
    expect(bySku.map((r) => r.productId)).toEqual([ids[6]]);

    const { rows: q } = await allPages(admin, 'location=q-&limit=2');
    expect(q).toHaveLength(3);
    expect(q.every((r) => r.branchId === SC2.id && r.location.startsWith('Q-'))).toBe(true);

    const { rows: withStock } = await allPages(admin, 'inStock=true&limit=1');
    expect(withStock.map((r) => r.productId).sort()).toEqual([ids[2], ids[3], ids[4]].sort());
    const { rows: anyStock } = await allPages(admin, 'inStock=false');
    expect(anyStock).toHaveLength(10);

    // Un texto con comodines de LIKE no los usa como comodines.
    const { rows: none } = await allPages(admin, 'q=PAG%25Correa');
    expect(none).toHaveLength(0);
  });

  it.each([
    ['quantity', 'desc'],
    ['quantity', 'asc'],
    ['sku', 'asc'],
    ['location', 'desc'],
    ['branch', 'asc'],
    ['product', 'desc'],
  ] as const)('orden por %s %s: de a 2, cada fila una vez y en orden', async (sort, dir) => {
    const { all, pages } = await allPages(admin, `sort=${sort}&dir=${dir}&limit=2`);
    expect(new Set(all.map((r) => `${r.productId}|${r.branchId}`)).size).toBe(all.length);
    expect(pages).toBe(Math.max(1, Math.ceil(all.length / 2)));
    const value = (r: StockItem) =>
      ({
        quantity: r.quantity,
        sku: r.sku,
        location: r.location,
        branch: r.branchName,
        product: r.productName,
      })[sort];
    const sign = dir === 'asc' ? 1 : -1;
    for (let i = 1; i < all.length; i++) {
      const [a, b] = [value(all[i - 1]!), value(all[i]!)];
      const c =
        sort === 'quantity'
          ? Number(a) - Number(b)
          : a.localeCompare(b, 'en', { sensitivity: 'variant' });
      // Solo se compara la columna elegida; los empates siguen por producto y sucursal.
      if (sort === 'quantity') expect(Math.sign(c) * sign).not.toBe(1);
      else if (a !== b)
        expect([a, b], `${sort} ${dir}`).toEqual(
          sign === 1 ? [a, b].sort() : [a, b].sort().reverse(),
        );
    }
  });

  it('422 INVALID_CURSOR si el cursor es de otro orden o de otros filtros', async () => {
    const code = async (query: string) => {
      const res = await f.request('GET', `/api/v1/stock?${query}`, admin);
      return [res.statusCode, res.json<Partial<ErrorBody>>().error?.code];
    };
    const bySku = (
      await f.request('GET', '/api/v1/stock?sort=sku&limit=1', admin)
    ).json<StockPage>();
    expect(await code(`sort=sku&limit=1&cursor=${bySku.nextCursor}`)).toEqual([200, undefined]);
    expect(await code(`limit=1&cursor=${bySku.nextCursor}`)).toEqual([422, 'INVALID_CURSOR']);
    expect(await code(`sort=sku&dir=desc&limit=1&cursor=${bySku.nextCursor}`)).toEqual([
      422,
      'INVALID_CURSOR',
    ]);
    const pag = (await f.request('GET', '/api/v1/stock?q=PAG&limit=1', admin)).json<StockPage>();
    expect(await code(`q=PAG%20B&limit=1&cursor=${pag.nextCursor}`)).toEqual([
      422,
      'INVALID_CURSOR',
    ]);
    expect(await code(`limit=1&cursor=${pag.nextCursor}`)).toEqual([422, 'INVALID_CURSOR']);
    expect(await code('sort=precio')).toEqual([422, 'VALIDATION_ERROR']);
    expect(await code('inStock=si')).toEqual([422, 'VALIDATION_ERROR']);
  });

  it('422: limit fuera de 1 a 200, cursor ilegible, o cursor con producto', async () => {
    const status = async (query: string) => {
      const res = await f.request('GET', `/api/v1/stock?${query}`, admin);
      return [res.statusCode, res.json<ErrorBody>().error.code];
    };
    for (const limit of ['0', '201', 'abc', '1.5']) {
      expect(await status(`limit=${limit}`), limit).toEqual([422, 'VALIDATION_ERROR']);
    }
    expect(await status('cursor=no-es-un-cursor')).toEqual([422, 'INVALID_CURSOR']);
    const page = (await f.request('GET', '/api/v1/stock?limit=1', admin)).json<StockPage>();
    const [productId] = [...mine];
    expect(await status(`productId=${productId}&cursor=${page.nextCursor}`)).toEqual([
      422,
      'VALIDATION_ERROR',
    ]);
  });
});
