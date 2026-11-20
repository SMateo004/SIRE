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
