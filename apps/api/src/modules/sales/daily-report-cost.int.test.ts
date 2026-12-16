// «Costo de lo vendido» del reporte del día y de la caja: el costo congelado de las unidades netas
// (vendidas menos devueltas) de las ventas completadas. Cada línea usa su propio costo congelado, no
// un promedio de la venta.
import { MoneyDecimal } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

interface Sold {
  id: string;
  number: number;
  lines: { id: string }[];
}

describe('costo de lo vendido en el reporte del día', () => {
  const f = useIdorFixture();
  let admin = '';
  let locationId = '';

  async function product(name: string, purchases: [quantity: string, unitCost: string][]) {
    const created = await f.request('POST', '/api/v1/productos', admin, {
      name,
      locations: [{ branchId: SC1.id, location: 'C-1' }],
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json<{ id: string }>().id;
    for (const [quantity, unitCost] of purchases) {
      const bought = await f.request('POST', '/api/v1/compras', admin, {
        branchId: SC1.id,
        items: [{ productId: id, quantity, unitCost }],
      });
      expect(bought.statusCode, bought.body).toBe(201);
    }
    const priced = await f.request('POST', `/api/v1/productos/${id}/precio`, admin, {
      price: '50',
      // El reporte no mira el margen: 50 Bs queda bajo el mínimo global y se aprueba confirmado.
      confirmBelowMinimum: true,
    });
    expect(priced.statusCode, priced.body).toBeLessThan(300);
    return id;
  }

  async function sell(lines: { productId: string; quantity: number }[], amount: string) {
    const res = await f.request('POST', '/api/v1/ventas', admin, {
      lines,
      payment: { method: 'CASH', amount },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<Sold>();
  }

  async function giveBack(sale: Sold, line: number, quantity: number) {
    const res = await f.request('POST', `/api/v1/ventas/${sale.id}/devolver`, admin, {
      items: [{ saleItemId: sale.lines[line]!.id, quantity }],
      reason: 'prueba del costo neto',
      branchId: SC1.id,
      locationId,
      refundMethod: 'CASH',
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  it('venta, devolución parcial, anulación y venta con dos costos: costo de las unidades netas', async () => {
    const token = await f.adminToken();
    const switched = await f.request('POST', '/api/v1/auth/active-branch', token, {
      branchCode: SC1.code,
    });
    admin = switched.json<{ accessToken: string }>().accessToken;
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );

    const filter = await product('Filtro a costo 38', [['20', '38']]);
    const plug = await product('Bujía a costo 12,50', [['20', '12.50']]);
    // Costo promedio de dos compras, 1 a 10 y 2 a 10,01.
    const belt = await product('Correa a costo promedio', [
      ['1', '10'],
      ['2', '10.01'],
    ]);
    const [place] = await f.q<{ location_id: string }>(
      'select location_id from product_branch where product_id = $1 and branch_id = $2',
      [filter, SC1.id],
    );
    locationId = place!.location_id;

    // 3 a costo 38 y se devuelve 1: 2 × 38 = 76.
    const partial = await sell([{ productId: filter, quantity: 3 }], '150');
    await giveBack(partial, 0, 1);

    // Anulada: no suma costo.
    const voided = await sell([{ productId: filter, quantity: 1 }], '50');
    const v = await f.request('POST', `/api/v1/ventas/${voided.id}/anular`, admin, {
      reason: 'cobro duplicado',
    });
    expect(v.statusCode, v.body).toBe(200);

    // Dos líneas con costos distintos, 2 × 38 y 4 × 12,50; se devuelve 1 bujía: 76 + 3 × 12,50.
    // Prorratear el costo de la venta por unidades daría otro número: (76 + 50) × 5/6 = 105.
    const mixed = await sell(
      [
        { productId: filter, quantity: 2 },
        { productId: plug, quantity: 4 },
      ],
      '300',
    );
    await giveBack(mixed, 1, 1);

    // Las 3 correas a costo promedio y se devuelve 1: dos tercios del costo congelado de la línea,
    // que no da exacto (30,02 × 2/3 = 20,0133…). El reporte no debe fallar.
    const averaged = await sell([{ productId: belt, quantity: 3 }], '150');
    await giveBack(averaged, 0, 1);
    const [line] = await f.q<{ cost: string }>(
      'select cost::text from sale_item where sale_id = $1',
      [averaged.id],
    );
    const beltNet = new MoneyDecimal(line!.cost).mul(2).div(3).toDecimalPlaces(4);
    expect(beltNet.gt(20) && beltNet.lt(20.03)).toBe(true);

    const res = await f.request('GET', '/api/v1/reportes/ventas-del-dia', admin);
    expect(res.statusCode, res.body).toBe(200);
    const { summary, cashClose } = res.json<{
      summary: { completedCount: number; completedTotal: string; cost: string };
      cashClose: { refunds: { count: number; total: string }; expectedCash: string };
    }>();
    // 76 + 113,50 + las correas. Sin restar lo devuelto, las dos primeras ventas daban 114 + 126.
    expect(summary.cost).toBe(beltNet.plus('189.50').toDecimalPlaces(2).toFixed(2));
    // La regla de reintegro no cambia: el total de ventas no resta devoluciones; la caja sí.
    expect(summary).toMatchObject({ completedCount: 3, completedTotal: '600.00' });
    expect(cashClose.refunds).toEqual({ count: 3, total: '150.00' });
    expect(cashClose.expectedCash).toBe('450.00');
  });
});
