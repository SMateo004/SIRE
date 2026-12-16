// Alta guiada (docs/informes/alta-producto.md) contra la API real y PostgreSQL: cálculo sin guardar
// (costo unitario = compra + prorrateo; precio por margen o margen por precio) y alta en UNA
// transacción. La API rechaza lo mismo que bloquea la pantalla: obligatorios que faltan, una zona que
// no está en la lista y un precio bajo el margen mínimo. Si una parte falla, no queda nada.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface ProductView {
  id: string;
  sku: string;
  priceStatus: string;
  locations: { branchId: string; location: string }[];
  createdBy: { username: string } | null;
}
interface ErrorBody {
  error: { code: string; message: string };
}
interface Quote {
  cost: {
    purchaseCost: string;
    extras: { freight: string; customs: string; other: string; total: string };
    allocatedPerUnit: string;
    unitCost: string;
  };
  price: string;
  margin: string;
  minMargin: string | null;
  level: string | null;
  belowMinimum: boolean;
}

describe('alta guiada de producto', () => {
  const f = useIdorFixture();
  let admin: string;
  let noCost: string;

  const quote = (token: string, body: Record<string, unknown>) =>
    f.request('POST', '/api/v1/productos/alta-guiada/calculo', token, body);
  const create = (token: string, body: Record<string, unknown>) =>
    f.request('POST', '/api/v1/productos/alta-guiada', token, body);

  // Compra 38,50 × 10 con flete 10 y aduana 12,50: costo unitario 40,75.
  const costing = { purchaseCost: '38.5', quantity: '10', freight: '10', customs: '12.5' };
  const valid = (name: string) => ({
    name,
    branchId: SC1.id,
    location: 'g-1',
    ...costing,
    price: '69.0678',
  });

  const leftovers = async (name: string) => {
    const [row] = await f.q<Record<string, number>>(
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

  it('prepara: margen global 20 %, la zona G-1 en SC1 y un usuario sin compra.registrar_costo', async () => {
    admin = await f.adminToken();
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) values ($1, 'GLOBAL', 0.2)",
      [ORG],
    );
    // La zona nace con un producto (D-07); el alta guiada solo la elige de la lista.
    const seeded = await f.request('POST', '/api/v1/productos', admin, {
      name: 'GUIADA Dueño de la zona',
      locations: [{ branchId: SC1.id, location: 'G-1' }],
    });
    expect(seeded.statusCode, seeded.body).toBe(201);
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Alta sin costo', 'ORGANIZATION') returning id",
      [ORG],
    );
    for (const key of [
      'producto.crear',
      'producto.ver',
      'precio.editar',
      'margen.ver',
      'stock.ajustar',
    ]) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    noCost = (await f.login((await f.createUser(role!.id, null)).username)).token;
  });

  it('cálculo por margen objetivo: costo con el desglose y precio redondeado hacia arriba', async () => {
    const res = await quote(admin, { ...costing, targetMargin: '0.25' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Quote>()).toMatchObject({
      cost: {
        purchaseCost: '38.5000',
        extras: { freight: '10.00', customs: '12.50', other: '0.00', total: '22.50' },
        allocatedPerUnit: '2.2500',
        unitCost: '40.7500',
      },
      // 40,75 ÷ (1 − 0,16 − 0,25) = 69,06779661…
      price: '69.0678',
      margin: '0.2500',
      minMargin: '0.2000',
      level: 'GLOBAL',
      belowMinimum: false,
    });
  });

  it('cálculo por precio: el margen que deja, con el mínimo propio que manda', async () => {
    const byPrice = await quote(admin, { ...costing, price: '65.26' });
    // (65,26 × 0,84 − 40,75) ÷ 65,26 = 0,21557462…
    expect(byPrice.json<Quote>()).toMatchObject({ price: '65.2600', margin: '0.2156' });
    const own = await quote(admin, { ...costing, price: '65.26', minMargin: '0.3' });
    expect(own.json<Quote>()).toMatchObject({
      minMargin: '0.3000',
      level: 'PRODUCT',
      belowMinimum: true,
    });
  });

  it('cálculo: uno de los dos (precio o margen), margen imposible 422, sin permisos 403', async () => {
    expect((await quote(admin, costing)).statusCode).toBe(422);
    expect((await quote(admin, { ...costing, price: '70', targetMargin: '0.2' })).statusCode).toBe(
      422,
    );
    const impossible = await quote(admin, { ...costing, targetMargin: '0.84' });
    expect(impossible.statusCode, impossible.body).toBe(422);
    expect(impossible.json<ErrorBody>().error.code).toBe('MARGIN_UNREACHABLE');
    expect((await quote(noCost, { ...costing, price: '70' })).statusCode).toBe(403);
  });

  it('alta: producto vendible, precio aprobado, kardex al costo con prorrateo y auditoría sin costos', async () => {
    const res = await create(admin, valid('GUIADA Amortiguador'));
    expect(res.statusCode, res.body).toBe(201);
    const product = res.json<ProductView>();
    expect(product).toMatchObject({
      priceStatus: 'SELLABLE',
      locations: [{ branchId: SC1.id, location: 'G-1' }],
      createdBy: { username: 'idor1' },
    });
    const [price] = await f.q<{ price: string }>(
      'select price::text from price_history where product_id = $1',
      [product.id],
    );
    expect(price!.price).toBe('69.0678');
    const moves = await f.q<{ type: string; quantity: string; unit_cost: string }>(
      'select type, quantity::text, unit_cost::text from stock_movement where product_id = $1',
      [product.id],
    );
    expect(moves).toEqual([{ type: 'INITIAL_STOCK', quantity: '10.000', unit_cost: '40.750000' }]);
    // La auditoría deja el alta del stock sin costos (allowlists.ts): el costo es del kardex.
    const [audit] = await f.q<{ after: Record<string, unknown> }>(
      "select after from audit_event where action = 'stock.initial_recorded' and entity_id = (select id::text from stock_movement where product_id = $1)",
      [product.id],
    );
    expect(audit!.after).toMatchObject({ type: 'INITIAL_STOCK', quantity: '10', location: 'G-1' });
    expect(JSON.stringify(audit!.after)).not.toMatch(/cost|38.5|40.75/i);
    expect(await leftovers('GUIADA Amortiguador')).toMatchObject({
      products: 1,
      prices: 1,
      movements: 1,
      places: 1,
    });
  });

  it('rechaza cada obligatorio que falta (lo que la pantalla bloquea) y no crea nada', async () => {
    for (const field of ['name', 'branchId', 'location', 'quantity', 'purchaseCost', 'price']) {
      const name = `GUIADA Falta ${field}`;
      const body: Record<string, unknown> = valid(name);
      delete body[field];
      const res = await create(admin, body);
      expect(res.statusCode, `${field}: ${res.body}`).toBe(422);
      expect(await leftovers(name)).toEqual(nothing);
    }
    for (const [field, value] of [
      ['quantity', '0'],
      ['quantity', '1.5'],
      ['purchaseCost', '0'],
      ['price', '0'],
      ['freight', '1.234'],
    ] as const) {
      const name = `GUIADA Inválido ${field} ${value}`;
      const res = await create(admin, { ...valid(name), [field]: value });
      expect(res.statusCode, `${field}=${value}: ${res.body}`).toBe(422);
      expect(await leftovers(name)).toEqual(nothing);
    }
  });

  it('rechaza una zona que no está en la lista de la sucursal (LOCATION_NOT_LISTED)', async () => {
    const res = await create(admin, { ...valid('GUIADA Zona nueva'), location: 'Z-NO-EXISTE' });
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json<ErrorBody>().error.code).toBe('LOCATION_NOT_LISTED');
    expect(await leftovers('GUIADA Zona nueva')).toEqual(nothing);
    const [zone] = await f.q<{ n: number }>(
      "select count(*)::int as n from location where code = 'Z-NO-EXISTE'",
    );
    expect(zone!.n).toBe(0);
  });

  it('una zona nueva solo con la marca explícita newZone: la crea y la asigna', async () => {
    const res = await create(admin, {
      ...valid('GUIADA Zona nueva marcada'),
      location: 'g-nueva',
      newZone: true,
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<ProductView>().locations).toEqual([{ branchId: SC1.id, location: 'G-NUEVA' }]);
    const zones = await f.request('GET', `/api/v1/stock/ubicaciones?branchId=${SC1.id}`, admin);
    expect(zones.json<{ items: { code: string }[] }>().items.map((z) => z.code)).toContain(
      'G-NUEVA',
    );
  });

  it('rechaza un precio bajo el margen mínimo propio o el global, con mensaje claro', async () => {
    const own = await create(admin, {
      ...valid('GUIADA Bajo propio'),
      price: '65.26',
      minMargin: '0.3',
    });
    expect(own.statusCode, own.body).toBe(422);
    expect(own.json<ErrorBody>().error).toMatchObject({
      code: 'BELOW_MIN_MARGIN',
      message:
        'Con el precio 65.26 Bs el margen queda en 21,56 %, menor que el margen mínimo propio (30 %). Sube el precio o cambia el margen mínimo.',
    });
    // Sin margen propio manda el global (20 %): 50 Bs deja 2,5 %.
    const global = await create(admin, { ...valid('GUIADA Bajo global'), price: '50' });
    expect(global.statusCode, global.body).toBe(422);
    expect(global.json<ErrorBody>().error.code).toBe('BELOW_MIN_MARGIN');
    expect(await leftovers('GUIADA Bajo propio')).toEqual(nothing);
    expect(await leftovers('GUIADA Bajo global')).toEqual(nothing);
  });

  it('sin margen.ver, el rechazo por margen no dice el margen ni el mínimo', async () => {
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Alta sin margen', 'ORGANIZATION') returning id",
      [ORG],
    );
    for (const key of [
      'producto.crear',
      'producto.ver',
      'precio.editar',
      'compra.registrar_costo',
      'stock.ajustar',
    ]) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    const blind = (await f.login((await f.createUser(role!.id, null)).username)).token;
    const res = await create(blind, { ...valid('GUIADA Sin margen'), price: '50' });
    expect(res.statusCode, res.body).toBe(422);
    const error = res.json<ErrorBody>().error;
    expect(error.code).toBe('BELOW_MIN_MARGIN');
    expect(error.message).not.toMatch(/[0-9]/);
    expect(await leftovers('GUIADA Sin margen')).toEqual(nothing);
  });

  it('sin compra.registrar_costo: 403 y nada creado', async () => {
    const res = await create(noCost, valid('GUIADA Sin costo'));
    expect(res.statusCode, res.body).toBe(403);
    expect(await leftovers('GUIADA Sin costo')).toEqual(nothing);
  });

  it('si la última parte (auditoría del stock) falla, se revierte todo: producto, precio, kardex y zona', async () => {
    await f.asOwner(`
      create function guided_test_fail() returns trigger language plpgsql as $$
      begin
        if new.action = 'stock.initial_recorded' then
          raise exception 'falla provocada por el test';
        end if;
        return new;
      end $$;
      create trigger guided_test_fail before insert on audit_event
        for each row execute function guided_test_fail();`);
    try {
      const res = await create(admin, valid('GUIADA Revierte'));
      expect(res.statusCode, res.body).toBe(500);
    } finally {
      await f.asOwner(`
        drop trigger guided_test_fail on audit_event;
        drop function guided_test_fail();`);
    }
    expect(await leftovers('GUIADA Revierte')).toEqual(nothing);
    // Y después, la misma alta pasa.
    expect((await create(admin, valid('GUIADA Revierte'))).statusCode).toBe(201);
  });
});
