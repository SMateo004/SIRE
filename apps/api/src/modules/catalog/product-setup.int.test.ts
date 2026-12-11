// Alta de producto en un paso (docs/informes/flujos.md §3) contra la API real y PostgreSQL: producto,
// precio aprobado y stock inicial en el kardex en UNA transacción. Si una parte falla, no queda nada.
// Cada parte pide su permiso: precio.editar, stock.ajustar en la sucursal y compra.registrar_costo.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface ProductView {
  id: string;
  sku: string;
  priceStatus: string;
  locations: { branchId: string; location: string }[];
}
interface ErrorBody {
  error: { code: string };
}

describe('alta de producto en un paso', () => {
  const f = useIdorFixture();
  let admin: string;
  let noPrice: string;
  let stockSc1: string;
  let noCost: string;

  const post = (token: string, payload: Record<string, unknown>) =>
    f.request('POST', '/api/v1/productos', token, payload);

  /** Todo lo que el alta pudo dejar de un producto con ese nombre: debe ser nada si falló. */
  const leftovers = async (name: string) => {
    const [row] = await f.q<{
      products: number;
      prices: number;
      movements: number;
      audits: number;
      places: number;
    }>(
      `select
         (select count(*)::int from product where organization_id = $1 and name = $2) as products,
         (select count(*)::int from price_history h join product p on p.id = h.product_id
           where p.name = $2) as prices,
         (select count(*)::int from stock_movement m join product p on p.id = m.product_id
           where p.name = $2) as movements,
         (select count(*)::int from audit_event a
           where a.action in ('product.created', 'price.changed', 'stock.initial_recorded')
             and a.after::text like '%' || $2 || '%') as audits,
         (select count(*)::int from product_branch pb join product p on p.id = pb.product_id
           where p.name = $2) as places`,
      [ORG, name],
    );
    return row!;
  };
  const nothing = { products: 0, prices: 0, movements: 0, audits: 0, places: 0 };

  const role = async (name: string, scope: 'ORGANIZATION' | 'BRANCH', keys: string[]) => {
    const [r] = await f.q<{ id: string }>(
      'insert into role (organization_id, name, scope) values ($1, $2, $3) returning id',
      [ORG, name, scope],
    );
    for (const key of keys) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        r!.id,
        key,
      ]);
    }
    return r!.id;
  };
  const userWith = async (orgRole: string, branchRole?: string) => {
    const user = await f.createUser(orgRole, null);
    if (branchRole) {
      await f.q(
        'insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, $3)',
        [user.id, branchRole, SC1.id],
      );
    }
    return (await f.login(user.username)).token;
  };

  it('prepara usuarios con permisos parciales', async () => {
    admin = await f.adminToken();
    const create = await role('Alta sin precio', 'ORGANIZATION', [
      'producto.crear',
      'producto.ver',
    ]);
    const createWithCost = await role('Alta con costo', 'ORGANIZATION', [
      'producto.crear',
      'producto.ver',
      'compra.registrar_costo',
    ]);
    const adjustSc1 = await role('Ajuste SC1', 'BRANCH', ['stock.ajustar']);
    noPrice = await userWith(create);
    stockSc1 = await userWith(createWithCost, adjustSc1);
    noCost = await userWith(create, adjustSc1);
  });

  it('todo junto: producto vendible, precio con quién lo aprobó, INITIAL_STOCK con costo y auditoría', async () => {
    const res = await post(admin, {
      name: 'UNPASO Pastilla de freno',
      locations: [{ branchId: SC1.id, location: 'a-3-2' }],
      price: '156.25',
      initialStock: [{ branchId: SC1.id, quantity: '5', unitCost: '100' }],
    });
    expect(res.statusCode, res.body).toBe(201);
    const product = res.json<ProductView>();
    expect(product.priceStatus).toBe('SELLABLE');
    expect(product.locations).toEqual([{ branchId: SC1.id, location: 'A-3-2' }]);

    const [price] = await f.q<{ price: string; approved: string; reason: string }>(
      `select h.price::text, u.username as approved, h.reason from price_history h
       join app_user u on u.id = h.approved_by_user_id where h.product_id = $1`,
      [product.id],
    );
    expect(price).toMatchObject({
      price: '156.2500',
      reason: 'Precio aprobado en el alta del producto',
    });

    const moves = await f.q<{ type: string; quantity: string; unit_cost: string; code: string }>(
      `select m.type, m.quantity::text, m.unit_cost::text, l.code from stock_movement m
       join location l on l.id = m.location_id where m.product_id = $1`,
      [product.id],
    );
    expect(moves).toEqual([
      { type: 'INITIAL_STOCK', quantity: '5.000', unit_cost: '100.000000', code: 'A-3-2' },
    ]);
    const stock = await f.request('GET', `/api/v1/stock?productId=${product.id}`, admin);
    expect(stock.json<{ items: { quantity: string; location: string }[] }>().items).toMatchObject([
      { quantity: '5', location: 'A-3-2' },
    ]);

    const actions = await f.q<{ action: string }>(
      `select action from audit_event
       where entity_id = $1 or after->>'productId' = $1::text order by occurred_at, action`,
      [product.id],
    );
    expect(actions.map((a) => a.action).sort()).toEqual([
      'price.changed',
      'product.created',
      'stock.initial_recorded',
    ]);
    expect(price!.approved).toBeTruthy();
  });

  it('sin precio ni stock sigue siendo el alta de siempre: precio pendiente y sin movimientos', async () => {
    const res = await post(noPrice, { name: 'UNPASO Solo datos' });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<ProductView>().priceStatus).toBe('PRICE_PENDING');
    expect(await leftovers('UNPASO Solo datos')).toMatchObject({ products: 1, movements: 0 });
  });

  it('si el stock falla después del precio, se revierte todo: ni producto, ni precio, ni ubicación', async () => {
    // SC2 no tiene ubicación en el pedido: el stock inicial falla con LOCATION_REQUIRED, después de
    // haber creado el producto, su ubicación en SC1 y su precio dentro de la misma transacción.
    const res = await post(admin, {
      name: 'UNPASO Revierte stock',
      locations: [{ branchId: SC1.id, location: 'R-1' }],
      price: '50',
      initialStock: [
        { branchId: SC1.id, quantity: '2', unitCost: '10' },
        { branchId: SC2.id, quantity: '1', unitCost: '10' },
      ],
    });
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json<ErrorBody>().error.code).toBe('LOCATION_REQUIRED');
    expect(await leftovers('UNPASO Revierte stock')).toEqual(nothing);
  });

  it('si el SKU ya existe, tampoco queda precio ni stock', async () => {
    const first = await post(admin, { name: 'UNPASO Original', sku: 'UNPASO-SKU-1' });
    expect(first.statusCode, first.body).toBe(201);
    const res = await post(admin, {
      name: 'UNPASO Repetido',
      sku: 'UNPASO-SKU-1',
      locations: [{ branchId: SC1.id, location: 'R-2' }],
      price: '20',
      initialStock: [{ branchId: SC1.id, quantity: '1', unitCost: '5' }],
    });
    expect(res.statusCode, res.body).toBe(409);
    expect(await leftovers('UNPASO Repetido')).toEqual(nothing);
  });

  it('cada parte pide su permiso, y sin él no se crea nada', async () => {
    const withPrice = await post(noPrice, { name: 'UNPASO Sin permiso precio', price: '10' });
    expect(withPrice.statusCode, withPrice.body).toBe(403);
    expect(await leftovers('UNPASO Sin permiso precio')).toEqual(nothing);

    // stock.ajustar solo en SC1: en SC2 no.
    const otherBranch = await post(stockSc1, {
      name: 'UNPASO Otra sucursal',
      locations: [{ branchId: SC2.id, location: 'S-1' }],
      initialStock: [{ branchId: SC2.id, quantity: '1', unitCost: '5' }],
    });
    expect(otherBranch.statusCode, otherBranch.body).toBe(404);
    expect(await leftovers('UNPASO Otra sucursal')).toEqual(nothing);

    // Con stock.ajustar en SC1 pero sin compra.registrar_costo: el costo es obligatorio, así que no.
    const withoutCost = await post(noCost, {
      name: 'UNPASO Sin permiso costo',
      locations: [{ branchId: SC1.id, location: 'S-2' }],
      initialStock: [{ branchId: SC1.id, quantity: '1', unitCost: '5' }],
    });
    expect(withoutCost.statusCode, withoutCost.body).toBe(403);
    expect(await leftovers('UNPASO Sin permiso costo')).toEqual(nothing);

    // Con los dos permisos en SC1, sin precio: entra el stock y el producto queda sin precio.
    const ok = await post(stockSc1, {
      name: 'UNPASO Stock sin precio',
      locations: [{ branchId: SC1.id, location: 'S-3' }],
      initialStock: [{ branchId: SC1.id, quantity: '3', unitCost: '7.5' }],
    });
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json<ProductView>().priceStatus).toBe('PRICE_PENDING');
    expect(await leftovers('UNPASO Stock sin precio')).toMatchObject({
      products: 1,
      prices: 0,
      movements: 1,
    });
  });

  it('422: stock sin costo, cantidad 0 o decimal, y dos líneas para la misma sucursal', async () => {
    const status = async (initialStock: unknown) =>
      (
        await post(admin, {
          name: 'UNPASO Inválido',
          locations: [{ branchId: SC1.id, location: 'V-1' }],
          initialStock,
        })
      ).statusCode;
    expect(await status([{ branchId: SC1.id, quantity: '1' }])).toBe(422);
    expect(await status([{ branchId: SC1.id, quantity: '0', unitCost: '1' }])).toBe(422);
    expect(await status([{ branchId: SC1.id, quantity: '1.5', unitCost: '1' }])).toBe(422);
    expect(
      await status([
        { branchId: SC1.id, quantity: '1', unitCost: '1' },
        { branchId: SC1.id, quantity: '2', unitCost: '1' },
      ]),
    ).toBe(422);
    expect(await leftovers('UNPASO Inválido')).toEqual(nothing);
  });

  it('las zonas de la sucursal se listan para elegirlas, con cuántos productos tiene cada una', async () => {
    const seller = (await f.login((await f.createSeller()).username)).token;
    const res = await f.request('GET', `/api/v1/stock/ubicaciones?branchId=${SC1.id}`, seller);
    expect(res.statusCode, res.body).toBe(200);
    const items = res.json<{ items: { code: string; products: number }[] }>().items;
    expect(items).toContainEqual({ code: 'A-3-2', products: 1 });
    // La zona del alta que se revirtió tampoco quedó.
    expect(items.some((z) => z.code === 'R-1')).toBe(false);
  });

  it('vista previa del margen: la fórmula de la venta y el mínimo que manda', async () => {
    const preview = (token: string, body: Record<string, unknown>) =>
      f.request('POST', '/api/v1/productos/vista-margen', token, body);
    // Costo 100 y margen del 20 % con IVA + IT del 16 %: 156,25 Bs (CLAUDE.md §3, lectura A).
    const res = await preview(admin, { price: '156.25', unitCost: '100', minMargin: '0.25' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      margin: '0.2000',
      minMargin: '0.2500',
      level: 'PRODUCT',
      belowMinimum: true,
    });
    const above = await preview(admin, { price: '156.25', unitCost: '100', minMargin: '0.15' });
    expect(above.json()).toMatchObject({ belowMinimum: false, level: 'PRODUCT' });
    // Sin precio.editar no hay vista previa.
    expect((await preview(noPrice, { price: '10', unitCost: '1' })).statusCode).toBe(403);
  });
  // Oleada 1 (modo autónomo): POST /productos juzga el margen con la misma función que la pantalla y
  // la venta. Antes de este cambio devolvía 201 con cualquier precio.
  it('rechaza con 422 un precio bajo el margen mínimo, con el costo del stock inicial, y no crea nada', async () => {
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) values ($1, 'GLOBAL', 0.2)",
      [ORG],
    );
    const below = await post(admin, {
      name: 'UNPASO Bajo margen',
      locations: [{ branchId: SC1.id, location: 'M-1' }],
      price: '12',
      initialStock: [{ branchId: SC1.id, quantity: '2', unitCost: '10' }],
    });
    expect(below.statusCode, below.body).toBe(422);
    expect(below.json<ErrorBody>().error.code).toBe('BELOW_MIN_MARGIN');
    expect(await leftovers('UNPASO Bajo margen')).toEqual(nothing);

    // El margen propio del cuerpo también cuenta: 156,25 deja 20 %, y el propio pide 25 %.
    const own = await post(admin, {
      name: 'UNPASO Bajo propio',
      locations: [{ branchId: SC1.id, location: 'M-2' }],
      minMargin: '0.25',
      price: '156.25',
      initialStock: [{ branchId: SC1.id, quantity: '1', unitCost: '100' }],
    });
    expect(own.statusCode, own.body).toBe(422);
    expect(await leftovers('UNPASO Bajo propio')).toEqual(nothing);

    // Justo en el mínimo (20 %): 156,25 con costo 100 pasa.
    const ok = await post(admin, {
      name: 'UNPASO En el minimo',
      locations: [{ branchId: SC1.id, location: 'M-3' }],
      price: '156.25',
      initialStock: [{ branchId: SC1.id, quantity: '1', unitCost: '100' }],
    });
    expect(ok.statusCode, ok.body).toBe(201);
  });
});
