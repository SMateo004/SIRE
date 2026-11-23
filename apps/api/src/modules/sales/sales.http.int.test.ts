// Contra la API real y PostgreSQL, con login y roles reales: un empleado con todos los permisos de
// venta, pero sin producto.ver_costo ni margen.ver, no recibe costo ni margen en ninguna respuesta.
// El precio aprobado (F13) todavía no existe: se reemplaza solo la fuente de precios.
import { PERMISSIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';
import { sensitiveKeysIn } from '../../testing/sensitive-audit.js';
import { postgresCatalog, SALES_CATALOG_FACTORY } from './internal/postgres/inventory-catalog.js';

const ORG = DEV_SEED.organization.id;
const [CENTRAL] = DEV_SEED.branches;
const prices = new Map<string, string>();

describe('ventas por HTTP: el empleado no ve costos', () => {
  const f = useIdorFixture((builder) =>
    builder
      .overrideProvider(SALES_CATALOG_FACTORY)
      .useValue((tx: Parameters<typeof postgresCatalog>[0]) => ({
        async productsForSale(organizationId: string, productIds: readonly string[]) {
          const products = await postgresCatalog(tx).productsForSale(organizationId, productIds);
          return products.map((p) => ({
            ...p,
            priceStatus: 'SELLABLE' as const,
            price: prices.get(p.id) ?? null,
          }));
        },
      })),
  );

  it('ninguna respuesta de ventas ni de cotizaciones lleva costo o margen', async () => {
    // Producto con stock y costo, por el kardex (compra del ADMIN).
    const admin = await f.adminToken();
    const [row] = await f.q<{ id: string }>(
      'insert into product (organization_id, sku, name) values ($1, $2, $3) returning id',
      [ORG, 'VEN-1', 'Filtro de prueba'],
    );
    const productId = row!.id;
    prices.set(productId, '100');
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) values ($1, 'GLOBAL', 0.2)",
      [ORG],
    );
    const bought = await f.request('POST', '/api/v1/compras', admin, {
      branchId: CENTRAL.id,
      supplierName: 'Proveedor de prueba',
      items: [{ productId, quantity: '10', unitCost: '40.0000', location: 'Z-01' }],
    });
    expect(bought.statusCode).toBe(201);

    // Empleado: todos los permisos de venta en la central; ningún permiso de costos.
    const keys = ['venta.crear', 'venta.descuento', 'venta.anular', 'venta.devolver'];
    expect(keys.every((k) => PERMISSIONS.find((p) => p.key === k)?.scope === 'BRANCH')).toBe(true);
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Vendedor sin costos', 'BRANCH') returning id",
      [ORG],
    );
    for (const key of keys) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    const user = await f.createUser(role!.id, CENTRAL.id);
    const token = (await f.login(user.username)).token;

    const [place] = await f.q<{ location_id: string }>(
      'select location_id from product_branch where product_id = $1 and branch_id = $2',
      [productId, CENTRAL.id],
    );

    const responses: { name: string; body: unknown }[] = [];
    const call = async (
      name: string,
      method: 'GET' | 'POST',
      url: string,
      expected: number,
      payload?: Record<string, unknown>,
    ) => {
      const res = await f.request(method, `/api/v1/${url}`, token, payload);
      expect(res.statusCode, `${name}: ${res.body}`).toBe(expected);
      responses.push({
        name,
        body: res.headers['content-type']?.includes('json') ? res.json() : res.body,
      });
      return res;
    };

    const created = await call('POST /ventas', 'POST', 'ventas', 201, {
      lines: [{ productId, quantity: 3, discount: '6' }],
      payment: { method: 'CASH', amount: '300' },
    });
    const sale = created.json<{ id: string; lines: { id: string }[] }>();
    await call('GET /ventas/:id', 'GET', `ventas/${sale.id}`, 200);
    await call('POST /ventas/:id/devolver', 'POST', `ventas/${sale.id}/devolver`, 200, {
      items: [{ saleItemId: sale.lines[0]!.id, quantity: 1 }],
      reason: 'no le sirvió',
      branchId: CENTRAL.id,
      locationId: place!.location_id,
      refundMethod: 'CASH',
    });
    const other = await call('POST /ventas (otra)', 'POST', 'ventas', 201, {
      lines: [{ productId, quantity: 1 }],
      payment: { method: 'QR', amount: '100' },
    });
    await call(
      'POST /ventas/:id/anular',
      'POST',
      `ventas/${other.json<{ id: string }>().id}/anular`,
      200,
      {
        reason: 'cobro duplicado',
      },
    );
    const quote = await call('POST /cotizaciones', 'POST', 'cotizaciones', 201, {
      lines: [{ productId, quantity: 1 }],
    });
    const quoteId = quote.json<{ id: string }>().id;
    await call('GET /cotizaciones', 'GET', 'cotizaciones?limit=10', 200);
    await call('GET /cotizaciones/:id', 'GET', `cotizaciones/${quoteId}`, 200);
    await call('GET /cotizaciones/:id/imprimir', 'GET', `cotizaciones/${quoteId}/imprimir`, 200);
    await call(
      'POST /cotizaciones/:id/convertir',
      'POST',
      `cotizaciones/${quoteId}/convertir`,
      201,
      {
        payment: { method: 'CASH', amount: '100' },
      },
    );

    for (const { name, body } of responses) {
      if (typeof body === 'string') {
        expect(body, name).not.toMatch(/costo|margen|40[.,]00/i);
      } else {
        expect(sensitiveKeysIn(body), name).toEqual([]);
        expect(JSON.stringify(body), name).not.toContain('40.0000');
      }
    }
    expect(responses).toHaveLength(10);
  });
});
