// Reporte de ventas del día y caja (solo lectura) contra la API real y PostgreSQL. El día es el de
// Bolivia (America/La_Paz). Las ventas anuladas no suman a la caja; las devoluciones en efectivo del
// día se descuentan del efectivo esperado. El cierre real está en cash-close.int.test.ts.
import { describe, expect, it } from 'vitest';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

interface Report {
  date: string;
  branch: { id: string; name: string };
  sales: {
    number: number;
    status: 'COMPLETED' | 'VOIDED';
    seller: string;
    total: string;
    payments: { method: string; amount: string; change: string }[];
  }[];
  summary: {
    completedCount: number;
    completedTotal: string;
    voidedCount: number;
    voidedTotal: string;
    discount: string;
    iva: string;
    it: string;
    belowMinimumCount: number;
    cost?: string;
  };
  cashClose: {
    byMethod: {
      method: string;
      salesCount: number;
      received: string;
      change: string;
      net: string;
      refunds: string;
    }[];
    refunds: { count: number; total: string };
    expectedCash: string;
  };
}

describe('reporte de ventas del día y cierre de caja', () => {
  const f = useIdorFixture();
  let sc1Admin: string;
  let seller: string;
  let reader: string;
  let productId = '';
  const numbers: number[] = [];

  const report = (token: string, query = '') =>
    f.request('GET', `/api/v1/reportes/ventas-del-dia${query}`, token);

  const switched = async (branchCode: string) => {
    const token = await f.adminToken();
    const res = await f.request('POST', '/api/v1/auth/active-branch', token, { branchCode });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  };

  const sell = async (token: string, quantity: number, method: string, amount: string) => {
    const res = await f.request('POST', '/api/v1/ventas', token, {
      lines: [{ productId, quantity }],
      payment: { method, amount },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string; number: number; lines: { id: string }[] }>();
  };

  it('prepara: producto con stock en SC1 y SC2 a costo 40, precio 100 y ventas del día', async () => {
    sc1Admin = await switched(SC1.code);
    const sc2Admin = await switched(SC2.code);
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
    const created = await f.request('POST', '/api/v1/productos', sc1Admin, {
      name: 'Producto del reporte',
      locations: [
        { branchId: SC1.id, location: 'R-1' },
        { branchId: SC2.id, location: 'R-2' },
      ],
    });
    productId = created.json<{ id: string }>().id;
    for (const branchId of [SC1.id, SC2.id]) {
      const bought = await f.request('POST', '/api/v1/compras', sc1Admin, {
        branchId,
        items: [{ productId, quantity: '10', unitCost: '40' }],
      });
      expect(bought.statusCode, bought.body).toBe(201);
    }
    await f.request('POST', `/api/v1/productos/${productId}/precio`, sc1Admin, { price: '100' });

    const cash = await sell(sc1Admin, 2, 'CASH', '250');
    const qr = await sell(sc1Admin, 1, 'QR', '100');
    const voided = await sell(sc1Admin, 1, 'CASH', '100');
    numbers.push(cash.number, qr.number, voided.number);
    const v = await f.request('POST', `/api/v1/ventas/${voided.id}/anular`, sc1Admin, {
      reason: 'cobro duplicado',
    });
    expect(v.statusCode, v.body).toBe(200);
    const [place] = await f.q<{ location_id: string }>(
      'select location_id from product_branch where product_id = $1 and branch_id = $2',
      [productId, SC1.id],
    );
    const r = await f.request('POST', `/api/v1/ventas/${qr.id}/devolver`, sc1Admin, {
      items: [{ saleItemId: qr.lines[0]!.id, quantity: 1 }],
      reason: 'no era el modelo',
      branchId: SC1.id,
      locationId: place!.location_id,
      refundMethod: 'CASH',
    });
    expect(r.statusCode, r.body).toBe(200);
    // En SC2: no entra en el reporte de SC1.
    await sell(sc2Admin, 1, 'CASH', '100');

    seller = (await f.login((await f.createSeller()).username)).token;
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) select organization_id, 'Lector de reportes', 'ORGANIZATION' from branch where id = $1 returning id",
      [SC1.id],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'reporte.ver')", [
      role!.id,
    ]);
    reader = (await f.login((await f.createUser(role!.id, null)).username)).token;
  });

  it('ventas del día de la sucursal activa: completadas, anuladas y su vendedor', async () => {
    const res = await report(sc1Admin);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<Report>();
    expect(body.branch.id).toBe(SC1.id);
    expect(body.sales.map((s) => [s.number, s.status, s.total])).toEqual([
      [numbers[0], 'COMPLETED', '200.00'],
      [numbers[1], 'COMPLETED', '100.00'],
      [numbers[2], 'VOIDED', '100.00'],
    ]);
    expect(body.sales[0]!.payments).toEqual([
      { method: 'CASH', amount: '250.00', change: '50.00' },
    ]);
    expect(body.summary).toMatchObject({
      completedCount: 2,
      completedTotal: '300.00',
      voidedCount: 1,
      voidedTotal: '100.00',
      belowMinimumCount: 0,
      // 3 unidades vendidas (sin la anulada) a costo 40, menos la de QR, que se devolvió: 2 × 40.
      cost: '80.00',
    });
  });

  it('cierre de caja: por forma de pago, devoluciones y efectivo esperado', async () => {
    const { cashClose } = (await report(sc1Admin)).json<Report>();
    expect(cashClose.byMethod).toEqual([
      {
        method: 'CASH',
        salesCount: 1,
        received: '250.00',
        change: '50.00',
        net: '200.00',
        refunds: '100.00',
      },
      {
        method: 'QR',
        salesCount: 1,
        received: '100.00',
        change: '0.00',
        net: '100.00',
        refunds: '0.00',
      },
      {
        method: 'TRANSFER',
        salesCount: 0,
        received: '0.00',
        change: '0.00',
        net: '0.00',
        refunds: '0.00',
      },
      {
        method: 'CARD',
        salesCount: 0,
        received: '0.00',
        change: '0.00',
        net: '0.00',
        refunds: '0.00',
      },
    ]);
    expect(cashClose.refunds).toEqual({ count: 1, total: '100.00' });
    // 200 en efectivo menos 100 devueltos.
    expect(cashClose.expectedCash).toBe('100.00');
  });

  it('otra sucursal y otro día', async () => {
    const sc2 = (await report(sc1Admin, `?branchId=${SC2.id}`)).json<Report>();
    expect(sc2.sales).toHaveLength(1);
    expect(sc2.cashClose.expectedCash).toBe('100.00');
    const yesterday = (await report(sc1Admin, '?fecha=2020-01-01')).json<Report>();
    expect(yesterday.sales).toEqual([]);
    expect(yesterday.summary).toMatchObject({ completedCount: 0, completedTotal: '0.00' });
    expect(yesterday.cashClose.expectedCash).toBe('0.00');
  });

  it('con reporte.ver sin producto.ver_costo: sin costo; sin reporte.ver: 403', async () => {
    const res = await report(reader, `?branchId=${SC1.id}`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Report>().summary).not.toHaveProperty('cost');
    expect((await report(seller)).statusCode).toBe(403);
  });

  it('sin sucursal activa ni branchId, fecha inválida o sucursal ajena: error claro', async () => {
    expect((await report(reader)).statusCode).toBe(422);
    expect((await report(sc1Admin, '?fecha=2026-13-40')).statusCode).toBe(422);
    expect((await report(sc1Admin, `?branchId=${crypto.randomUUID()}`)).statusCode).toBe(404);
  });

  it('el reporte solo lee: el cierre se registra en otra ruta (POST /caja/cierres)', async () => {
    const res = await f.request('POST', '/api/v1/reportes/ventas-del-dia', sc1Admin, {});
    expect(res.statusCode).toBe(404);
  });
});
