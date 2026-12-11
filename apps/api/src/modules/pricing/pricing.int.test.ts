// F13: precio aprobado del producto, contra la API real y PostgreSQL. El precio vigente es el último
// del historial; fijarlo exige precio.editar, deja auditoría y vuelve vendible al producto.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const SC1 = DEV_SEED.branches.find((b) => b.code === 'SC1')!;

interface PriceView {
  productId: string;
  price: string;
  priceStatus: string;
  approvedByUserId: string;
  reason: string | null;
  createdAt: string;
}

describe('F13: precio aprobado del producto', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  let productId: string;

  it('prepara ADMIN, vendedor y un producto con precio pendiente', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    const [row] = await f.q<{ id: string; price_status: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'F13-1', 'Filtro F13') returning id, price_status",
      [ORG],
    );
    productId = row!.id;
    expect(row!.price_status).toBe('PRICE_PENDING');
  });

  it('sin precio.editar: 403; precio inválido: 422; producto de otra organización: 404', async () => {
    const url = `/api/v1/productos/${productId}/precio`;
    expect((await f.request('POST', url, seller, { price: '150' })).statusCode).toBe(403);
    // Con producto.ver de organización pero sin precio.editar: ve el historial y no fija precios
    // (agregado por la mutación F-M3: el vendedor del seed no distinguía los dos permisos).
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Solo catálogo', 'ORGANIZATION') returning id",
      [ORG],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'producto.ver')", [
      role!.id,
    ]);
    const viewer = (await f.login((await f.createUser(role!.id, null)).username)).token;
    expect((await f.request('POST', url, viewer, { price: '150' })).statusCode).toBe(403);
    const visible = await f.request('GET', `/api/v1/productos/${productId}/precios`, viewer);
    expect(visible.statusCode).toBe(200);
    for (const price of ['0', '-1', '1.23456', 150, '']) {
      expect((await f.request('POST', url, admin, { price })).statusCode, String(price)).toBe(422);
    }
    expect((await f.request('POST', url, admin, { price: '150', extra: 1 })).statusCode).toBe(422);
    const [other] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'AJENO-1', 'Ajeno') returning id",
      [f.otherOrgId],
    );
    const foreign = await f.request('POST', `/api/v1/productos/${other!.id}/precio`, admin, {
      price: '150',
    });
    expect(foreign.statusCode).toBe(404);
  });

  it('el historial de un producto que no existe, o de otra organización, da 404', async () => {
    const [other] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'AJENO-2', 'Ajeno 2') returning id",
      [f.otherOrgId],
    );
    for (const id of [other!.id, '018f0000-0000-7000-8000-00000000dead']) {
      expect((await f.request('GET', `/api/v1/productos/${id}/precios`, admin)).statusCode).toBe(
        404,
      );
    }
  });

  it('fijar el precio lo vuelve vendible, queda en el historial y en la auditoría', async () => {
    const res = await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, {
      price: '150',
      reason: 'Precio de lanzamiento',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<PriceView>()).toMatchObject({
      productId,
      price: '150.0000',
      priceStatus: 'SELLABLE',
      reason: 'Precio de lanzamiento',
    });
    const [product] = await f.q<{ price_status: string }>(
      'select price_status from product where id = $1',
      [productId],
    );
    expect(product!.price_status).toBe('SELLABLE');
    const audit = await f.q<{ action: string; after: unknown; reason: string | null }>(
      "select action, after, reason from audit_event where entity_id = $1 and action = 'price.changed'",
      [productId],
    );
    expect(audit).toEqual([expect.objectContaining({ reason: 'Precio de lanzamiento' })]);
    expect(JSON.stringify(audit[0]!.after)).toContain('150.0000');
  });

  it('un precio nuevo reemplaza al vigente sin borrar el anterior; el historial no se edita', async () => {
    const res = await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, {
      price: '160.50',
    });
    expect(res.statusCode).toBe(201);
    // El vendedor ve el historial: producto.ver le llega por "Consulta de catálogo", de organización
    // (2026-11-19; antes recibía 403 porque lo tenía en un rol de sucursal).
    const fromSeller = await f.request('GET', `/api/v1/productos/${productId}/precios`, seller);
    expect(fromSeller.statusCode).toBe(200);
    const history = await f.request('GET', `/api/v1/productos/${productId}/precios`, admin);
    expect(history.statusCode).toBe(200);
    const body = history.json<{ current: PriceView | null; history: PriceView[] }>();
    expect(body.current?.price).toBe('160.5000');
    expect(body.history.map((h) => h.price)).toEqual(['160.5000', '150.0000']);
    const client = await f.q<{ n: string }>(
      'select count(*)::text as n from price_history where product_id = $1',
      [productId],
    );
    expect(client[0]!.n).toBe('2');
    await expect(
      f.q('update price_history set price = 1 where product_id = $1', [productId]),
    ).rejects.toThrow();
    await expect(
      f.q('delete from price_history where product_id = $1', [productId]),
    ).rejects.toThrow();
  });

  it('la venta usa el precio vigente: sin 409 PRODUCT_NOT_SELLABLE', async () => {
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) values ($1, 'GLOBAL', 0.1)",
      [ORG],
    );
    const bought = await f.request('POST', '/api/v1/compras', admin, {
      branchId: SC1.id,
      items: [{ productId, quantity: '5', unitCost: '80.0000', location: 'F-13' }],
    });
    expect(bought.statusCode).toBe(201);
    const sale = await f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId, quantity: 1 }],
      payment: { method: 'CASH', amount: '200' },
    });
    expect(sale.statusCode, sale.body).toBe(201);
    expect(sale.json()).toMatchObject({
      lines: [{ unitPrice: '160.5000' }],
      totals: { total: '160.5000' },
      payment: { change: '39.5000' },
    });
  });

  it('bajo el margen mínimo avisa con el margen por sucursal y aprueba solo con confirmación', async () => {
    // Costo promedio 80 en SC1 (la compra de arriba) y mínimo global 10 %: con 90 Bs el margen
    // después de IVA e IT es negativo.
    const preview = await f.request('POST', `/api/v1/productos/${productId}/precio/vista`, admin, {
      price: '90',
    });
    expect(preview.statusCode, preview.body).toBe(200);
    const seen = preview.json<{
      belowMinimum: boolean;
      branches: { branchId: string; belowMinimum: boolean; unitCost?: string; margin?: string }[];
    }>();
    expect(seen.belowMinimum).toBe(true);
    expect(seen.branches).toEqual([
      expect.objectContaining({ branchId: SC1.id, belowMinimum: true, unitCost: '80.0000' }),
    ]);
    expect(Number(seen.branches[0]!.margin)).toBeLessThan(0);

    // Sin margen.ver la vista previa no responde: probar precios revelaría el costo.
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Precios sin margen', 'ORGANIZATION') returning id",
      [ORG],
    );
    await f.q(
      "insert into role_permission (role_id, permission_key) values ($1, 'precio.editar'), ($1, 'producto.ver')",
      [role!.id],
    );
    const pricer = (await f.login((await f.createUser(role!.id, null)).username)).token;
    const blind = await f.request('POST', `/api/v1/productos/${productId}/precio/vista`, pricer, {
      price: '90',
    });
    expect(blind.statusCode).toBe(403);

    const url = `/api/v1/productos/${productId}/precio`;
    const refused = await f.request('POST', url, admin, { price: '90' });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ error: { code: 'PRICE_BELOW_MINIMUM' } });
    expect(refused.body).toContain('Confirma para aprobarlo igual');
    const before = await f.q<{ n: string }>(
      'select count(*)::text as n from price_history where product_id = $1',
      [productId],
    );

    const confirmed = await f.request('POST', url, admin, {
      price: '90',
      reason: 'Liquidación',
      confirmBelowMinimum: true,
    });
    expect(confirmed.statusCode, confirmed.body).toBe(201);
    expect(confirmed.json()).toMatchObject({
      price: '90.0000',
      assessment: { belowMinimum: true },
    });
    const after = await f.q<{ n: string }>(
      'select count(*)::text as n from price_history where product_id = $1',
      [productId],
    );
    expect(Number(after[0]!.n)).toBe(Number(before[0]!.n) + 1);
    const [audit] = await f.q<{ after: Record<string, unknown> }>(
      "select after from audit_event where entity_id = $1 and action = 'price.changed' order by occurred_at desc limit 1",
      [productId],
    );
    expect(audit!.after).toMatchObject({
      price: '90.0000',
      belowMinimum: true,
      belowMinimumBranchIds: [SC1.id],
    });
    // La auditoría no lleva costos ni márgenes (ADR-007): con el margen se despejaría el costo.
    expect(audit!.after).not.toHaveProperty('margins');
    expect(JSON.stringify(audit!.after)).not.toContain('80.0000');
  });

  it('un producto sin precio aprobado sigue sin venderse (409)', async () => {
    const [row] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'F13-2', 'Sin precio') returning id",
      [ORG],
    );
    const res = await f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId: row!.id, quantity: 1 }],
      payment: { method: 'CASH', amount: '10' },
    });
    expect(res.statusCode).toBe(409);
    expect(f.errorShape(res).code).toBe('PRODUCT_NOT_SELLABLE');
  });
});
