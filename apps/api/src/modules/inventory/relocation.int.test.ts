// Reubicación de un producto (D-07, CLAUDE.md §3) contra la API real y PostgreSQL: una sola zona por
// sucursal, el cambio pide stock.reubicar en la sucursal y motivo, deja dos movimientos RELOCATION en
// el kardex si hay stock (salida de la zona vieja, entrada en la nueva) y queda auditado.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface Relocated {
  from: string;
  to: string;
  quantity: string;
  movementIds: string[];
}
interface ErrorBody {
  error: { code: string };
}

describe('reubicación de productos', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  let warehouseSc1: string;
  const ids = { stocked: '', empty: '', unplaced: '' };

  const relocate = (token: string, body: Record<string, unknown>) =>
    f.request('POST', '/api/v1/stock/reubicaciones', token, body);
  const product = async (name: string, locations: { branchId: string; location: string }[]) => {
    const res = await f.request('POST', '/api/v1/productos', admin, { name, locations });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };
  const balances = (productId: string) =>
    f.q<{ code: string; quantity: string }>(
      `select l.code, sb.quantity::text from stock_balance sb join location l on l.id = sb.location_id
       where sb.product_id = $1 order by l.code`,
      [productId],
    );

  it('prepara productos con y sin stock, un vendedor y un almacenista de SC1', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Reubica SC1', 'BRANCH') returning id",
      [ORG],
    );
    await f.q(
      "insert into role_permission (role_id, permission_key) values ($1, 'stock.reubicar')",
      [role!.id],
    );
    warehouseSc1 = (await f.login((await f.createUser(role!.id, SC1.id)).username)).token;

    ids.stocked = await product('REUB Amortiguador', [
      { branchId: SC1.id, location: 'a-1' },
      { branchId: SC2.id, location: 'z-9' },
    ]);
    ids.empty = await product('REUB Sin stock', [{ branchId: SC1.id, location: 'a-2' }]);
    ids.unplaced = await product('REUB Sin ubicación', []);
    const stockIn = await f.request('POST', '/api/v1/stock/ajustes', admin, {
      productId: ids.stocked,
      branchId: SC1.id,
      quantity: '5',
      reason: 'conteo inicial',
      unitCost: '10',
    });
    expect(stockIn.statusCode, stockIn.body).toBe(201);
  });

  it('con stock: dos movimientos RELOCATION al promedio, el saldo pasa de zona y queda auditado', async () => {
    const res = await relocate(warehouseSc1, {
      productId: ids.stocked,
      branchId: SC1.id,
      location: ' b-2 ',
      reason: 'Se reordenó el pasillo B',
    });
    expect(res.statusCode, res.body).toBe(201);
    const moved = res.json<Relocated>();
    expect(moved).toMatchObject({ from: 'A-1', to: 'B-2', quantity: '5' });
    expect(moved.movementIds).toHaveLength(2);

    const moves = await f.q<{ type: string; quantity: string; unit_cost: string; code: string }>(
      `select m.type, m.quantity::text, m.unit_cost::text, l.code from stock_movement m
       join location l on l.id = m.location_id
       where m.product_id = $1 and m.type = 'RELOCATION' order by m.quantity`,
      [ids.stocked],
    );
    expect(moves).toEqual([
      { type: 'RELOCATION', quantity: '-5.000', unit_cost: '10.000000', code: 'A-1' },
      { type: 'RELOCATION', quantity: '5.000', unit_cost: '10.000000', code: 'B-2' },
    ]);
    // Stock = suma de movimientos: la zona vieja queda en 0 y la nueva con todo. SC2 no cambia.
    expect(await balances(ids.stocked)).toEqual([
      { code: 'A-1', quantity: '0.000' },
      { code: 'B-2', quantity: '5.000' },
    ]);
    const [cost] = await f.q<{ average_cost: string }>(
      'select average_cost::text from product_cost where product_id = $1 and branch_id = $2',
      [ids.stocked, SC1.id],
    );
    expect(cost!.average_cost).toBe('10.000000');
    const stock = await f.request('GET', `/api/v1/stock?productId=${ids.stocked}`, admin);
    expect(
      stock.json<{ items: { branchId: string; location: string; quantity: string }[] }>().items,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ branchId: SC1.id, location: 'B-2', quantity: '5' }),
        expect.objectContaining({ branchId: SC2.id, location: 'Z-9' }),
      ]),
    );

    const [audit] = await f.q<{ before: unknown; after: unknown; reason: string }>(
      "select before, after, reason from audit_event where action = 'stock.relocated' and after->>'productId' = $1",
      [ids.stocked],
    );
    expect(audit).toMatchObject({
      before: { location: 'A-1', quantity: '5' },
      after: { location: 'B-2', quantity: '5' },
      reason: 'Se reordenó el pasillo B',
    });
  });

  it('después de reubicar, las salidas salen de la zona nueva', async () => {
    const out = await f.request('POST', '/api/v1/stock/ajustes', admin, {
      productId: ids.stocked,
      branchId: SC1.id,
      quantity: '-2',
      reason: 'rotura',
    });
    expect(out.statusCode, out.body).toBe(201);
    expect(out.json<{ location: string; stockAfter: string }>()).toMatchObject({
      location: 'B-2',
      stockAfter: '3',
    });
  });

  it('sin stock solo cambia la zona: ningún movimiento de cantidad 0', async () => {
    const res = await relocate(admin, {
      productId: ids.empty,
      branchId: SC1.id,
      location: 'A-1',
      reason: 'Junto a los amortiguadores',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<Relocated>()).toMatchObject({
      from: 'A-2',
      to: 'A-1',
      quantity: '0',
      movementIds: [],
    });
    const [moves] = await f.q<{ n: number }>(
      'select count(*)::int as n from stock_movement where product_id = $1',
      [ids.empty],
    );
    expect(moves!.n).toBe(0);
    const [place] = await f.q<{ code: string }>(
      `select l.code from product_branch pb join location l on l.id = pb.location_id
       where pb.product_id = $1 and pb.branch_id = $2`,
      [ids.empty, SC1.id],
    );
    expect(place!.code).toBe('A-1');
  });

  it('errores: misma zona, sin motivo, sin ubicación previa; y nada cambia', async () => {
    const code = async (body: Record<string, unknown>) => {
      const res = await relocate(admin, body);
      return [res.statusCode, res.json<ErrorBody>().error.code];
    };
    const base = { productId: ids.stocked, branchId: SC1.id, reason: 'motivo válido' };
    expect(await code({ ...base, location: 'b-2' })).toEqual([409, 'SAME_LOCATION']);
    expect(await code({ ...base, location: 'C-1', reason: '' })).toEqual([422, 'VALIDATION_ERROR']);
    expect(
      await code({ productId: ids.unplaced, branchId: SC1.id, location: 'C-1', reason: 'motivo' }),
    ).toEqual([422, 'LOCATION_REQUIRED']);
    expect(await balances(ids.stocked)).toEqual([
      { code: 'A-1', quantity: '0.000' },
      { code: 'B-2', quantity: '3.000' },
    ]);
  });

  it('permiso: el vendedor no reubica; el almacenista de SC1 no reubica en SC2', async () => {
    const body = { productId: ids.stocked, location: 'Q-1', reason: 'probar permiso' };
    expect((await relocate(seller, { ...body, branchId: SC1.id })).statusCode).toBe(403);
    expect((await relocate(warehouseSc1, { ...body, branchId: SC2.id })).statusCode).toBe(404);
    const [n] = await f.q<{ n: number }>(
      "select count(*)::int as n from audit_event where action = 'stock.relocated'",
    );
    expect(n!.n).toBe(2);
  });
});
