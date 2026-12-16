// Buscador del catálogo contra la API real y PostgreSQL (CLAUDE.md §7, ADR-027 §8): código y texto en
// un solo cuadro, exactas arriba y parciales debajo, stock por sucursal con ubicación según permisos,
// costo solo con producto.ver_costo y equivalentes en los dos sentidos, sin transitividad.
import { describe, expect, it } from 'vitest';
import { useIdorFixture, SC1, SC2 } from '../../testing/idor-fixture.js';

interface BranchStock {
  branchId: string;
  branchName: string;
  quantity: string;
  location: string | null;
}
interface Item {
  id: string;
  sku: string;
  name: string;
  match: 'EXACT' | 'PARTIAL';
  priceStatus: string;
  price: string | null;
  matchedCode: { type: string; code: string } | null;
  stock: BranchStock[];
  hasEquivalents: boolean;
  realCost?: string | null;
  margin?: string | null;
  equivalenceType?: string;
  compatibility?: { status: string; notes: string | null };
}
interface SearchBody {
  view: 'BASIC' | 'WITH_COST';
  items: Item[];
  query: {
    raw: string;
    mode: string;
    normalizedCode: string | null;
    detectedVehicle?: { make: string; model: string; year: number | null } | null;
  };
  facets: { brands: { id: string; count: number }[]; categories: unknown[] };
  nextCursor: string | null;
}

describe('GET /catalog/search y equivalentes', () => {
  const f = useIdorFixture();
  let admin: string;
  let adminSc1: string;
  let seller: string;
  let noCatalog: string;
  let ownBranchOnly: string;
  const id: Record<'iridio' | 'platino' | 'cobre' | 'typo' | 'alt' | 'other', string> = {
    iridio: '',
    platino: '',
    cobre: '',
    typo: '',
    alt: '',
    other: '',
  };

  const search = (token: string, query: string) =>
    f.request('GET', `/api/v1/catalog/search?${query}`, token);
  const ok = async (token: string, query: string) => {
    const res = await search(token, query);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<SearchBody>();
  };
  const product = async (payload: Record<string, unknown>) => {
    const res = await f.request('POST', '/api/v1/productos', admin, payload);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  const stockIn = async (productId: string, branchId: string, quantity: string, cost: string) => {
    const res = await f.request('POST', '/api/v1/stock/ajustes', admin, {
      productId,
      branchId,
      quantity,
      reason: 'conteo inicial',
      unitCost: cost,
    });
    expect(res.statusCode, res.body).toBe(201);
  };

  it('prepara productos, stock, precios, equivalencias y usuarios', async () => {
    admin = await f.adminToken();
    const brand = await f.request('POST', '/api/v1/marcas', admin, { name: 'Kalmar Test' });
    expect(brand.statusCode, brand.body).toBe(201);
    const brandId = brand.json<{ id: string }>().id;
    const both = [
      { branchId: SC1.id, location: 'A-1' },
      { branchId: SC2.id, location: 'B-1' },
    ];
    id.iridio = await product({
      name: 'Bujía iridio Kalmar',
      brandId,
      codes: [{ type: 'OEM', code: 'KAL-90210' }],
      locations: both,
    });
    id.platino = await product({ name: 'Bujía platino Kalmar', brandId, locations: both });
    id.cobre = await product({ name: 'Bujía cobre Kalmar', locations: both });
    id.typo = await product({ name: 'Bujía Kalmor', locations: both });
    id.alt = await product({ name: 'Calentador Ventrix', locations: both });
    id.other = await product({ name: 'Bomba Ventrix', locations: both });
    await stockIn(id.iridio, SC1.id, '5', '20');
    await stockIn(id.cobre, SC2.id, '3', '18.5');
    const price = await f.request('POST', `/api/v1/productos/${id.iridio}/precio`, admin, {
      price: '50.00',
    });
    expect(price.statusCode, price.body).toBe(201);
    // Sin endpoint de equivalencias todavía: se cargan como lo haría el importador.
    const pair = async (a: string, b: string, type: string) => {
      const [x, y] = a < b ? [a, b] : [b, a];
      await f.q(
        `insert into product_equivalence (organization_id, product_a_id, product_b_id, type)
         select organization_id, $1, $2, $3 from product where id = $1`,
        [x, y, type],
      );
    };
    await pair(id.platino, id.cobre, 'IDENTICAL');
    await pair(id.platino, id.alt, 'ALTERNATIVE');
    // cobre ↔ other no hace que platino ↔ other.
    await pair(id.cobre, id.other, 'IDENTICAL');

    seller = (await f.login((await f.createSeller()).username)).token;
    const switched = await f.request('POST', '/api/v1/auth/active-branch', admin, {
      branchCode: SC1.code,
    });
    expect(switched.statusCode, switched.body).toBe(200);
    adminSc1 = switched.json<{ accessToken: string }>().accessToken;
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ((select organization_id from branch where id = $1), 'Solo stock', 'BRANCH') returning id",
      [SC1.id],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'stock.ver')", [
      role!.id,
    ]);
    const noCatalogUser = await f.createUser(role!.id, SC1.id);
    noCatalog = (await f.login(noCatalogUser.username)).token;
    // Catálogo (organización) y stock.ver en SC1, sin stock.ver_otras_sucursales.
    const [catalogRole] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ((select organization_id from branch where id = $1), 'Solo catálogo', 'ORGANIZATION') returning id",
      [SC1.id],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'producto.ver')", [
      catalogRole!.id,
    ]);
    const own = await f.createUser(role!.id, SC1.id);
    await f.q(
      'insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, null)',
      [own.id, catalogRole!.id],
    );
    ownBranchOnly = (await f.login(own.username)).token;
  });

  it('texto: las exactas arriba y las parciales debajo; las facetas cuentan solo las exactas', async () => {
    const body = await ok(admin, 'q=bujia%20kalmar');
    expect(body.query).toMatchObject({ raw: 'bujia kalmar', mode: 'TEXT', normalizedCode: null });
    const ids = body.items.map((i) => i.id);
    expect(new Set(ids.slice(0, 3))).toEqual(new Set([id.iridio, id.platino, id.cobre]));
    expect(body.items.slice(0, 3).every((i) => i.match === 'EXACT')).toBe(true);
    expect(body.items[3]).toMatchObject({ id: id.typo, match: 'PARTIAL' });
    expect(body.items).toHaveLength(4);
    expect(body.facets.brands).toEqual([expect.objectContaining({ count: 2 })]);
    expect(body.nextCursor).toBeNull();
  });

  it('texto paginado: las parciales solo en la primera página', async () => {
    const first = await ok(admin, 'q=bujia%20kalmar&limit=2');
    expect(first.items.map((i) => i.match)).toEqual(['EXACT', 'EXACT', 'PARTIAL']);
    expect(first.nextCursor).not.toBeNull();
    const second = await ok(admin, `q=bujia%20kalmar&limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((i) => i.match)).toEqual(['EXACT']);
    expect(second.nextCursor).toBeNull();
    const all = [...first.items, ...second.items].filter((i) => i.match === 'EXACT');
    expect(new Set(all.map((i) => i.id)).size).toBe(3);
  });

  it('código: normalizado, exacto arriba y por prefijo como parcial', async () => {
    const exact = await ok(admin, 'q=kal%2090210');
    expect(exact.query).toMatchObject({ mode: 'CODE', normalizedCode: 'KAL90210' });
    expect(exact.items[0]).toMatchObject({
      id: id.iridio,
      match: 'EXACT',
      matchedCode: { type: 'OEM', code: 'KAL-90210' },
    });
    const prefix = await ok(admin, 'q=KAL-902');
    expect(prefix.items[0]).toMatchObject({ id: id.iridio, match: 'PARTIAL' });
    // Un SKU es un código INTERNAL.
    const sku = (await ok(admin, 'q=bujia%20iridio%20kalmar')).items[0]!.sku;
    expect((await ok(admin, `q=${sku}`)).items[0]).toMatchObject({
      id: id.iridio,
      matchedCode: { type: 'INTERNAL' },
    });
  });

  // Criterio literal de PLAN.md, fase 1. En los dos sentidos: guardado con separadores y sin ellos.
  it('«0 986-AF 0143» y «0986AF0143» devuelven el mismo producto', async () => {
    const spaced = await product({
      name: 'Filtro criterio uno',
      codes: [{ type: 'OEM', code: '0 986-AF 0143' }],
    });
    for (const text of ['0 986-AF 0143', '0986AF0143']) {
      const body = await ok(admin, `q=${encodeURIComponent(text)}`);
      expect(
        body.items.filter((i) => i.match === 'EXACT').map((i) => i.id),
        text,
      ).toEqual([spaced]);
      expect(body.query, text).toMatchObject({ mode: 'CODE', normalizedCode: '0986AF0143' });
    }
  });

  it('precio aprobado y estado de precio', async () => {
    const items = (await ok(admin, 'q=bujia%20kalmar')).items;
    expect(items.find((i) => i.id === id.iridio)).toMatchObject({
      price: '50.00',
      priceStatus: 'SELLABLE',
    });
    expect(items.find((i) => i.id === id.platino)).toMatchObject({
      price: null,
      priceStatus: 'PRICE_PENDING',
    });
  });

  it('stock por sucursal: el vendedor ve la ubicación solo en su sucursal', async () => {
    const forAdmin = (await ok(admin, 'q=bujia%20iridio%20kalmar')).items[0]!;
    expect(forAdmin.stock).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ branchId: SC1.id, quantity: '5.000', location: 'A-1' }),
        expect.objectContaining({ branchId: SC2.id, quantity: '0.000', location: 'B-1' }),
      ]),
    );
    const forSeller = (await ok(seller, 'q=bujia%20iridio%20kalmar')).items[0]!;
    expect(forSeller.stock).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ branchId: SC1.id, quantity: '5.000', location: 'A-1' }),
        expect.objectContaining({ branchId: SC2.id, quantity: '0.000', location: null }),
      ]),
    );
  });

  it('sin stock.ver_otras_sucursales solo se ve la propia sucursal', async () => {
    const item = (await ok(ownBranchOnly, 'q=bujia%20iridio%20kalmar')).items[0]!;
    expect(item.stock).toEqual([
      expect.objectContaining({ branchId: SC1.id, quantity: '5.000', location: 'A-1' }),
    ]);
  });

  it('costo: solo con producto.ver_costo, y de la sucursal activa', async () => {
    const forSeller = await ok(seller, 'q=bujia%20iridio%20kalmar');
    expect(forSeller.view).toBe('BASIC');
    expect(forSeller.items[0]).not.toHaveProperty('realCost');
    expect(forSeller.items[0]).not.toHaveProperty('margin');
    // La sucursal activa es de la sesión: otro admin, sin sucursal activa, no ve costo.
    const noBranch = await ok(await f.adminToken(), 'q=bujia%20iridio%20kalmar');
    expect(noBranch.view).toBe('WITH_COST');
    expect(noBranch.items[0]!.realCost).toBeNull();
    const inSc1 = await ok(adminSc1, 'q=bujia%20iridio%20kalmar');
    expect(inSc1.items[0]!.realCost).toBe('20.000000');
  });

  it('equivalentes: con stock, primero los idénticos, en los dos sentidos y sin transitividad', async () => {
    const platino = (await ok(admin, 'q=bujia%20platino%20kalmar')).items[0]!;
    expect(platino).toMatchObject({ id: id.platino, hasEquivalents: true });
    const res = await f.request(
      'GET',
      `/api/v1/catalog/products/${id.platino}/equivalents`,
      seller,
    );
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<{ view: string; items: Item[] }>();
    expect(body.view).toBe('BASIC');
    expect(body.items.map((i) => [i.id, i.equivalenceType])).toEqual([
      [id.cobre, 'IDENTICAL'],
      [id.alt, 'ALTERNATIVE'],
    ]);
    expect(body.items[0]!.stock).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ branchId: SC2.id, quantity: '3.000', location: null }),
      ]),
    );
    expect(body.items[0]).not.toHaveProperty('realCost');
    const back = await f.request('GET', `/api/v1/catalog/products/${id.cobre}/equivalents`, admin);
    expect(back.json<{ items: Item[] }>().items.map((i) => i.id)).toEqual(
      expect.arrayContaining([id.platino, id.other]),
    );
  });

  // PD-15: el vehículo se reconoce dentro del texto («corolla 2010 bujía»), sin elegirlo aparte.
  it('vehículo en el texto: filtra por compatibilidad y por el año dentro del rango', async () => {
    const [{ organization_id: org }] = (await f.q<{ organization_id: string }>(
      'select organization_id from product where id = $1',
      [id.iridio],
    )) as [{ organization_id: string }];
    const vehicle = async (model: string, from: number, to: number) =>
      (
        await f.q<{ id: string }>(
          `insert into vehicle (organization_id, make, model, generation, year_from, year_to)
           values ($1, 'Toyota', $2, $3, $4, $5) returning id`,
          [org, model, `${from}-${to}`, from, to],
        )
      )[0]!.id;
    const fit = (productId: string, vehicleId: string, notes: string | null = null) =>
      f.q(
        `insert into product_compatibility (organization_id, product_id, vehicle_id, notes)
         values ($1, $2, $3, $4)`,
        [org, productId, vehicleId, notes],
      );
    const corollaOld = await vehicle('Corolla', 2008, 2013);
    const corollaNew = await vehicle('Corolla', 2014, 2019);
    const hilux = await vehicle('Hilux', 2005, 2015);
    await fit(id.iridio, corollaOld, 'Motor 1.8');
    await fit(id.platino, corollaNew);
    await fit(id.cobre, hilux);

    const ids = (body: SearchBody) => body.items.map((i) => i.id).sort();
    const in2010 = await ok(admin, `q=${encodeURIComponent('corolla 2010 bujia')}`);
    expect(in2010.query.detectedVehicle).toEqual({ make: 'Toyota', model: 'Corolla', year: 2010 });
    expect(ids(in2010)).toEqual([id.iridio]);
    expect(in2010.items[0]).toMatchObject({
      compatibility: { status: 'COMPATIBLE', notes: 'Motor 1.8' },
    });

    expect(ids(await ok(admin, `q=${encodeURIComponent('Bujía COROLLA 2016')}`))).toEqual([
      id.platino,
    ]);
    // Sin año: todos los rangos del modelo. Sin más palabras: todo lo compatible.
    expect(ids(await ok(admin, `q=${encodeURIComponent('bujia corolla')}`))).toEqual(
      [id.iridio, id.platino].sort(),
    );
    const onlyModel = await ok(admin, 'q=corolla');
    expect(ids(onlyModel)).toEqual([id.iridio, id.platino].sort());
    expect(onlyModel.query.detectedVehicle).toEqual({
      make: 'Toyota',
      model: 'Corolla',
      year: null,
    });
    expect(ids(await ok(admin, `q=${encodeURIComponent('toyota hilux 2010')}`))).toEqual([
      id.cobre,
    ]);
    // Un año fuera de todos los rangos: nada compatible.
    expect((await ok(admin, `q=${encodeURIComponent('corolla 2030 bujia')}`)).items).toEqual([]);
    // Sin un modelo conocido, la búsqueda de texto no cambia.
    expect((await ok(admin, 'q=bujia%20kalmar')).query.detectedVehicle).toBeNull();
  });

  it('sin producto.ver: 403; parámetros inválidos: 422; producto inexistente: 404', async () => {
    expect((await search(noCatalog, 'q=bujia')).statusCode).toBe(403);
    for (const query of ['q=', 'q=bujia&limit=51', 'q=bujia&limit=0', 'q=bujia&extra=1']) {
      expect((await search(admin, query)).statusCode, query).toBe(422);
    }
    const badCursor = await search(admin, 'q=bujia&cursor=no-es-un-cursor');
    expect([badCursor.statusCode, f.errorShape(badCursor).code]).toEqual([422, 'INVALID_CURSOR']);
    const missing = await f.request(
      'GET',
      `/api/v1/catalog/products/${crypto.randomUUID()}/equivalents`,
      admin,
    );
    expect(missing.statusCode).toBe(404);
  });

  it('/auth/me trae los permisos efectivos y las sucursales accesibles', async () => {
    const res = await f.request('GET', '/api/v1/auth/me', seller);
    expect(res.statusCode, res.body).toBe(200);
    const me = res.json<{
      permissions: string[];
      branches: { id: string; code: string; name: string }[];
    }>();
    expect(me.permissions).toEqual(expect.arrayContaining(['producto.ver', 'venta.crear']));
    expect(me.permissions).not.toContain('producto.ver_costo');
    expect(me.branches.map((b) => b.code)).toEqual([SC1.code]);
    const forAdmin = (await f.request('GET', '/api/v1/auth/me', adminSc1)).json<{
      permissions: string[];
    }>();
    expect(forAdmin.permissions).toEqual(
      expect.arrayContaining(['producto.ver_costo', 'venta.bajo_margen', 'venta.crear']),
    );
  });
});
