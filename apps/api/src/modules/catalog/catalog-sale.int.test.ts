// Venta con el margen mínimo fijado por la API del catálogo, de punta a punta y sin SQL: marca,
// categoría, margen de categoría y global, interruptor y producto (con ubicación inicial y margen
// propio) por el catálogo; compra, precio aprobado y venta por sus rutas. Comprueba que ventas lee lo
// que escribe el catálogo y respeta la precedencia producto > categoría > global (D-05).
//
// Margen = (precio × (1 − 0,16) − costo) / precio. Con costo 50 y precio 100: (84 − 50) / 100 = 0,34.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const SC1 = DEV_SEED.branches.find((b) => b.code === 'SC1')!;

interface SaleLine {
  min_margin: string;
  min_margin_level: string;
  below_minimum: boolean;
  margin: string;
}

describe('venta con el margen mínimo del catálogo', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  let productId: string;

  const sell = (quantity: number, reason?: string) =>
    f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId, quantity }],
      payment: { method: 'CASH', amount: String(100 * quantity) },
      ...(reason ? { belowMarginAuthorization: { reason } } : {}),
    });
  const lastLine = async () =>
    (
      await f.q<SaleLine>(
        `select i.min_margin, i.min_margin_level, i.below_minimum, i.margin
           from sale_item i join sale s on s.id = i.sale_id
          where i.product_id = $1 order by s.created_at desc limit 1`,
        [productId],
      )
    )[0]!;
  const ok = (res: { statusCode: number; body: string }, status = 200) =>
    expect(res.statusCode, res.body).toBe(status);

  it('prepara todo por la API: catálogo, márgenes, interruptor, compra y precio', async () => {
    admin = await f.adminToken();
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Vendedor de la prueba', 'BRANCH') returning id",
      [ORG],
    );
    for (const key of ['venta.crear', 'stock.ver']) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    seller = (await f.login((await f.createUser(role!.id, SC1.id)).username)).token;

    const brand = await f.request('POST', '/api/v1/marcas', admin, { name: 'Monroe' });
    ok(brand, 201);
    const category = await f.request('POST', '/api/v1/categorias', admin, {
      name: 'Suspensión',
    });
    ok(category, 201);
    const categoryId = category.json<{ id: string }>().id;
    ok(
      await f.request('PUT', `/api/v1/categorias/${categoryId}/margen-minimo`, admin, {
        minMargin: '0.10',
      }),
    );
    ok(await f.request('PUT', '/api/v1/configuracion/margen-global', admin, { minMargin: '0.05' }));
    ok(
      await f.request('PUT', '/api/v1/configuracion/alerta-margen', admin, {
        belowMarginRequiresAuthorization: true,
      }),
    );
    const created = await f.request('POST', '/api/v1/productos', admin, {
      name: 'Amortiguador delantero',
      brandId: brand.json<{ id: string }>().id,
      categoryId,
      locations: [{ branchId: SC1.id, location: 'g-01' }],
      minMargin: '0.40',
    });
    ok(created, 201);
    productId = created.json<{ id: string }>().id;

    // La compra usa la ubicación que fijó el catálogo; otra sería una reubicación.
    const purchase = await f.request('POST', '/api/v1/compras', admin, {
      branchId: SC1.id,
      supplierName: 'Proveedor de la prueba',
      items: [{ productId, quantity: '5', unitCost: '50.0000', location: 'G-01' }],
      extraCosts: [],
    });
    ok(purchase, 201);
    ok(
      // 100 Bs queda bajo el margen propio (0,40): desde 2026-12-03 se aprueba con confirmación.
      await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, {
        price: '100',
        confirmBelowMinimum: true,
      }),
      201,
    );
  });

  it('margen del producto (0,40) con el interruptor encendido: el vendedor no vende a 0,34', async () => {
    const res = await sell(1, 'Cliente frecuente');
    expect(f.errorShape(res)).toMatchObject({
      status: 403,
      code: 'BELOW_MARGIN_AUTHORIZATION_REQUIRED',
    });
  });

  it('sin margen propio, rige la categoría (0,10): se vende sin alerta', async () => {
    ok(await f.request('PATCH', `/api/v1/productos/${productId}`, admin, { minMargin: null }));
    ok(await sell(1), 201);
    expect(await lastLine()).toMatchObject({
      min_margin: '0.1000',
      min_margin_level: 'CATEGORY',
      below_minimum: false,
      margin: '0.3400',
    });
  });

  it('sin margen de categoría, rige el global (0,05)', async () => {
    const [{ id }] = (await f.q<{ id: string }>(
      "select id from category where organization_id = $1 and name = 'Suspensión'",
      [ORG],
    )) as [{ id: string }];
    ok(
      await f.request('PUT', `/api/v1/categorias/${id}/margen-minimo`, admin, { minMargin: null }),
    );
    ok(await sell(1), 201);
    expect(await lastLine()).toMatchObject({ min_margin: '0.0500', min_margin_level: 'GLOBAL' });
  });

  it('margen del producto de nuevo y el interruptor apagado: se vende y queda marcada bajo el mínimo', async () => {
    ok(await f.request('PATCH', `/api/v1/productos/${productId}`, admin, { minMargin: '0.40' }));
    ok(
      await f.request('PUT', '/api/v1/configuracion/alerta-margen', admin, {
        belowMarginRequiresAuthorization: false,
      }),
    );
    ok(await sell(1), 201);
    expect(await lastLine()).toMatchObject({
      min_margin: '0.4000',
      min_margin_level: 'PRODUCT',
      below_minimum: true,
    });
  });
});
