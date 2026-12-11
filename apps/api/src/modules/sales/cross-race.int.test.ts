// Carreras cruzadas (OLEADA 5): venta, anulación, devolución, envío de transferencia y compra del MISMO
// producto, de dos en dos y a la vez, por HTTP. Para cada par (incluida la misma operación dos veces):
// nada responde 500 ni se bloquea en cruz, y el saldo de la sucursal es exactamente lo que dicen las
// operaciones que sí se aceptaron (saldo = suma de movimientos, nunca negativo).
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

type Op = 'sale' | 'void' | 'return' | 'transfer' | 'purchase';
const OPS: Op[] = ['sale', 'void', 'return', 'transfer', 'purchase'];
/** Cuánto cambia el saldo de SC1 cuando la operación se acepta. */
const DELTA: Record<Op, number> = { sale: -5, void: 1, return: 1, transfer: -4, purchase: 5 };
const ROUNDS = 2;

describe('carreras entre venta, anulación, devolución, transferencia y compra', () => {
  const f = useIdorFixture();
  let admin: string;

  const post = (url: string, body: unknown) =>
    f.app.inject({
      method: 'POST',
      url,
      remoteAddress: f.nextIp(),
      headers: {
        authorization: `Bearer ${admin}`,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      payload: JSON.stringify(body),
    });
  const num = async (sql: string, values: unknown[]) =>
    Number((await f.q<{ n: string | null }>(sql, values))[0]!.n ?? 0);

  it('prepara el ADMIN en SC1 con la política de margen', async () => {
    const token = await f.adminToken();
    const switched = await f.request('POST', '/api/v1/auth/active-branch', token, {
      branchCode: SC1.code,
    });
    admin = switched.json<{ accessToken: string }>().accessToken;
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
  });

  /** Un producto nuevo con 10 en SC1, precio, y lo que cada operación necesita. */
  async function prepare() {
    const created = await post('/api/v1/productos', {
      name: `Carrera ${randomUUID().slice(0, 8)}`,
      locations: [
        { branchId: SC1.id, location: 'R-1' },
        { branchId: SC2.id, location: 'R-2' },
      ],
    });
    expect(created.statusCode, created.body).toBe(201);
    const productId = created.json<{ id: string }>().id;
    expect(
      (
        await post('/api/v1/compras', {
          branchId: SC1.id,
          items: [{ productId, quantity: '10', unitCost: '40' }],
        })
      ).statusCode,
    ).toBe(201);
    expect((await post(`/api/v1/productos/${productId}/precio`, { price: '100' })).statusCode).toBe(
      201,
    );
    const sell = async () => {
      const res = await post('/api/v1/ventas', {
        lines: [{ productId, quantity: 1 }],
        payment: { method: 'CASH', amount: '100' },
      });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<{ id: string; lines: { id: string }[] }>();
    };
    const toVoid = await sell();
    const toReturn = await sell();
    const transfer = await post('/api/v1/transferencias', {
      originBranchId: SC1.id,
      destinationBranchId: SC2.id,
      items: [{ productId, quantity: '4' }],
    });
    expect(transfer.statusCode, transfer.body).toBe(201);
    const [zone] = await f.q<{ location_id: string }>(
      'select location_id from stock_balance where product_id = $1 and branch_id = $2 and quantity > 0',
      [productId, SC1.id],
    );
    return { productId, toVoid, toReturn, transferId: transfer.json<{ id: string }>().id, zone };
  }
  type Prepared = Awaited<ReturnType<typeof prepare>>;

  const run = (op: Op, p: Prepared) => {
    switch (op) {
      case 'sale':
        return post('/api/v1/ventas', {
          lines: [{ productId: p.productId, quantity: 5 }],
          payment: { method: 'CASH', amount: '500' },
        });
      case 'void':
        return post(`/api/v1/ventas/${p.toVoid.id}/anular`, { reason: 'Carrera' });
      case 'return':
        return post(`/api/v1/ventas/${p.toReturn.id}/devolver`, {
          items: [{ saleItemId: p.toReturn.lines[0]!.id, quantity: 1 }],
          reason: 'Carrera',
          branchId: SC1.id,
          locationId: p.zone!.location_id,
          refundMethod: 'CASH',
        });
      case 'transfer':
        return post(`/api/v1/transferencias/${p.transferId}/enviar`, {});
      case 'purchase':
        return post('/api/v1/compras', {
          branchId: SC1.id,
          items: [{ productId: p.productId, quantity: '5', unitCost: '41' }],
        });
    }
  };

  const pairs: [Op, Op][] = OPS.flatMap((a, i) => OPS.slice(i).map((b): [Op, Op] => [a, b]));

  it.each(pairs)(
    '%s y %s a la vez sobre el mismo producto',
    async (a, b) => {
      for (let round = 0; round < ROUNDS; round++) {
        const p = await prepare();
        // El saldo antes de la carrera: 10 - 1 (anulable) - 1 (devolvible) = 8.
        const start = await num(
          'select sum(quantity)::text as n from stock_balance where product_id = $1 and branch_id = $2',
          [p.productId, SC1.id],
        );
        expect(start).toBe(8);
        const [ra, rb] = await Promise.all([run(a, p), run(b, p)]);
        for (const res of [ra, rb]) {
          expect(res.statusCode, `${a}+${b}: ${res.body}`).toBeLessThan(500);
        }
        const accepted = [
          [a, ra],
          [b, rb],
        ].filter(([, res]) => (res as typeof ra).statusCode < 300) as [Op, typeof ra][];
        expect(accepted.length, `${a}+${b}: ninguna se aceptó`).toBeGreaterThan(0);
        const expected = start + accepted.reduce((sum, [op]) => sum + DELTA[op], 0);
        const balance = await num(
          'select sum(quantity)::text as n from stock_balance where product_id = $1 and branch_id = $2',
          [p.productId, SC1.id],
        );
        const movements = await num(
          'select sum(quantity)::text as n from stock_movement where product_id = $1 and branch_id = $2',
          [p.productId, SC1.id],
        );
        expect(balance, `${a}+${b}: saldo`).toBe(expected);
        expect(movements, `${a}+${b}: suma de movimientos`).toBe(balance);
        expect(balance).toBeGreaterThanOrEqual(0);
        // Ninguna fila del saldo queda negativa en ninguna ubicación ni sucursal.
        expect(
          await num(
            'select count(*)::text as n from stock_balance where product_id = $1 and quantity < 0',
            [p.productId],
          ),
        ).toBe(0);
      }
    },
    60_000,
  );
});
