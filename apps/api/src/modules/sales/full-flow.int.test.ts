// Flujo completo por la API real, con PostgreSQL, login y roles reales, sin reemplazar ningún
// proveedor: compra → stock → precio aprobado (F13) → venta → anulación → devolución → cotización.
// Lo único que entra por SQL es lo que todavía no tiene API: el alta del producto (catálogo) y el
// margen mínimo global (configuración).
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';
import { sensitiveKeysIn } from '../../testing/sensitive-audit.js';

const ORG = DEV_SEED.organization.id;
const SC1 = DEV_SEED.branches.find((b) => b.code === 'SC1')!;

interface Movement {
  type: string;
  quantity: string;
  unitCost: string;
  location: string;
  referenceType: string | null;
  reversesMovementId: string | null;
}

describe('flujo completo por la API real', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  let productId: string;
  let locationId: string;

  const kardex = async () => {
    const res = await f.request(
      'GET',
      `/api/v1/productos/${productId}/kardex?branchId=${SC1.id}`,
      admin,
    );
    expect(res.statusCode).toBe(200);
    return res.json<{ stock: string; movements: Movement[] }>();
  };
  const stockInSc1 = async () => (await kardex()).stock;

  it('prepara: ADMIN, vendedor de SC1, producto y margen mínimo global', async () => {
    admin = await f.adminToken();
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Vendedor del flujo', 'BRANCH') returning id",
      [ORG],
    );
    for (const key of ['venta.crear', 'venta.anular', 'venta.devolver', 'stock.ver']) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    seller = (await f.login((await f.createUser(role!.id, SC1.id)).username)).token;
    const [row] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'FLUJO-1', 'Amortiguador del flujo') returning id",
      [ORG],
    );
    productId = row!.id;
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) values ($1, 'GLOBAL', 0.2)",
      [ORG],
    );
  });

  it('compra: 10 unidades a 40 con flete 2,00; costo real 40,2000 y stock 10', async () => {
    const res = await f.request('POST', '/api/v1/compras', admin, {
      branchId: SC1.id,
      supplierName: 'Proveedor del flujo',
      items: [{ productId, quantity: '10', unitCost: '40.0000', location: 'F-01' }],
      extraCosts: [{ kind: 'FREIGHT', amount: '2.00', allocation: 'BY_VALUE' }],
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<{ items: { realUnitCost: string }[] }>().items[0]!.realUnitCost).toBe(
      '40.2000',
    );
    expect(await stockInSc1()).toBe('10');
    const stock = await f.request('GET', `/api/v1/stock?productId=${productId}`, admin);
    expect(stock.json()).toMatchObject({
      items: [{ branchId: SC1.id, location: 'F-01', quantity: '10', averageCost: '40.2000' }],
    });
    const [place] = await f.q<{ location_id: string }>(
      'select location_id from product_branch where product_id = $1 and branch_id = $2',
      [productId, SC1.id],
    );
    locationId = place!.location_id;
  });

  it('sin precio aprobado no se vende; el ADMIN fija 100 y se puede vender', async () => {
    const before = await f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId, quantity: 1 }],
      payment: { method: 'CASH', amount: '100' },
    });
    expect(f.errorShape(before)).toMatchObject({ status: 409, code: 'PRODUCT_NOT_SELLABLE' });
    const priced = await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, {
      price: '100',
    });
    expect(priced.statusCode).toBe(201);
  });

  it('venta de 3: SALE_EXIT al costo promedio, stock 7, sin costos para el vendedor', async () => {
    const res = await f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId, quantity: 3 }],
      payment: { method: 'CASH', amount: '300' },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ totals: { total: '300.0000' }, branchId: SC1.id });
    expect(sensitiveKeysIn(res.json())).toEqual([]);
    expect(await stockInSc1()).toBe('7');
    expect((await kardex()).movements[0]).toMatchObject({
      type: 'SALE_EXIT',
      quantity: '-3',
      unitCost: '40.2000',
      referenceType: 'sale',
    });
  });

  it('anulación: CANCELLATION de la salida y el stock vuelve a 10', async () => {
    const sale = await f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId, quantity: 3 }],
      payment: { method: 'QR', amount: '300' },
    });
    expect(await stockInSc1()).toBe('4');
    const exit = (await kardex()).movements[0]!;
    const voided = await f.request(
      'POST',
      `/api/v1/ventas/${sale.json<{ id: string }>().id}/anular`,
      seller,
      { reason: 'cobro duplicado' },
    );
    expect(voided.statusCode).toBe(200);
    expect(voided.json()).toMatchObject({ status: 'VOIDED' });
    expect(await stockInSc1()).toBe('7');
    expect((await kardex()).movements[0]).toMatchObject({
      type: 'CANCELLATION',
      quantity: '3',
      unitCost: exit.unitCost,
    });
  });

  it('devolución parcial: 1 de 2 vuelve a F-01 al costo congelado; stock 6', async () => {
    const sale = await f.request('POST', '/api/v1/ventas', seller, {
      lines: [{ productId, quantity: 2 }],
      payment: { method: 'CASH', amount: '200' },
    });
    const body = sale.json<{ id: string; lines: { id: string }[] }>();
    expect(await stockInSc1()).toBe('5');
    const returned = await f.request('POST', `/api/v1/ventas/${body.id}/devolver`, seller, {
      items: [{ saleItemId: body.lines[0]!.id, quantity: 1 }],
      reason: 'no era el modelo',
      branchId: SC1.id,
      locationId,
      refundMethod: 'CASH',
    });
    expect(returned.statusCode, returned.body).toBe(200);
    expect(returned.json()).toMatchObject({ returns: [{ refundTotal: '100.0000' }] });
    expect(await stockInSc1()).toBe('6');
    expect((await kardex()).movements[0]).toMatchObject({
      type: 'RETURN',
      quantity: '1',
      unitCost: '40.2000',
      location: 'F-01',
      referenceType: 'sale_return',
    });
  });

  it('cotización: no reserva stock, se imprime en BOB y al convertir descuenta', async () => {
    const quote = await f.request('POST', '/api/v1/cotizaciones', seller, {
      lines: [{ productId, quantity: 4 }],
    });
    expect(quote.statusCode).toBe(201);
    const quoteId = quote.json<{ id: string }>().id;
    expect(await stockInSc1()).toBe('6');
    const printed = await f.request('GET', `/api/v1/cotizaciones/${quoteId}/imprimir`, seller);
    expect(printed.statusCode).toBe(200);
    expect(printed.body).toContain('Bs 400,00');
    expect(printed.body).toContain('Amortiguador del flujo');
    const converted = await f.request('POST', `/api/v1/cotizaciones/${quoteId}/convertir`, seller, {
      payment: { method: 'TRANSFER', amount: '400' },
    });
    expect(converted.statusCode, converted.body).toBe(201);
    expect(await stockInSc1()).toBe('2');
    const read = await f.request('GET', `/api/v1/cotizaciones/${quoteId}`, seller);
    expect(read.json()).toMatchObject({ status: 'CONVERTED' });
  });

  it('al final, el saldo es la suma de los movimientos del kardex', async () => {
    const { stock, movements } = await kardex();
    const total = movements.reduce((sum, m) => sum + Number(m.quantity), 0);
    expect(String(total)).toBe(stock);
    expect(stock).toBe('2');
    expect(movements.map((m) => m.type).sort()).toEqual(
      [
        'CANCELLATION',
        'PURCHASE_ENTRY',
        'RETURN',
        'SALE_EXIT',
        'SALE_EXIT',
        'SALE_EXIT',
        'SALE_EXIT',
      ].sort(),
    );
  });
});
