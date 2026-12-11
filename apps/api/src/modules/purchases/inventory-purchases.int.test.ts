import type { Database } from '@sisrep/db';
import { PERMISSIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { DATABASE } from '../../infra/database/index.js';
import { PublicHttpError } from '../../infra/http/index.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';
import { StockService } from '../inventory/index.js';

// HITO "Inventario y compras" contra la API real y PostgreSQL. Los números son los casos calculados a
// mano de docs/informes/inventario-compras.md.

const ORG = DEV_SEED.organization.id;
const [CENTRAL, SC1] = DEV_SEED.branches;
const COST_KEYS = new Set([
  'averageCost',
  'unitCost',
  'allocatedExtra',
  'realUnitCost',
  'extraCosts',
]);

/** Todas las claves de un JSON, a cualquier profundidad. */
function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, found));
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      found.add(key);
      keysOf(child, found);
    }
  }
  return found;
}
const costKeysIn = (body: unknown) => [...keysOf(body)].filter((k) => COST_KEYS.has(k));

describe('inventario y compras', () => {
  const f = useIdorFixture();
  let admin: string;
  let productSeq = 0;

  const newProduct = async (name = 'Repuesto ficticio') => {
    const [row] = await f.q<{ id: string }>(
      'insert into product (organization_id, sku, name) values ($1, $2, $3) returning id',
      [ORG, `INV-${++productSeq}`, `${name} ${productSeq}`],
    );
    return row!.id;
  };

  /**
   * Usuario con un rol hecho a medida. Si algún permiso es de organización, el rol también lo es (un
   * rol de sucursal no otorga permisos de organización) y vale en todas las sucursales; si no, es un
   * rol de la sucursal indicada.
   */
  const userWith = async (permissions: string[], branchId = CENTRAL.id) => {
    const organizationScoped = permissions.some(
      (key) => PERMISSIONS.find((p) => p.key === key)?.scope === 'ORGANIZATION',
    );
    const [role] = await f.q<{ id: string }>(
      'insert into role (organization_id, name, scope) values ($1, $2, $3) returning id',
      [ORG, `Rol de prueba ${++productSeq}`, organizationScoped ? 'ORGANIZATION' : 'BRANCH'],
    );
    for (const key of permissions) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    const user = await f.createUser(role!.id, organizationScoped ? null : branchId);
    return (await f.login(user.username)).token;
  };

  const purchase = (token: string, body: Record<string, unknown>) =>
    f.request('POST', '/api/v1/compras', token, body);

  const stockService = () => f.app.get(StockService);
  const db = () => f.app.get<symbol, Database>(DATABASE);

  it('prepara el ADMIN', async () => {
    admin = await f.adminToken();
  });

  it('compra con flete por valor y aduana por unidad: reparto al centavo con residuo al de mayor valor', async () => {
    const [a, b, c] = [await newProduct(), await newProduct(), await newProduct()];
    const res = await purchase(admin, {
      branchId: CENTRAL.id,
      supplierName: 'Proveedor ficticio',
      items: [
        { productId: a, quantity: '4', unitCost: '2.5', location: ' z-01 ' },
        { productId: b, quantity: '2', unitCost: '10', location: 'Z-01' },
        { productId: c, quantity: '1', unitCost: '10.0000', location: 'Z-02' },
      ],
      extraCosts: [
        { kind: 'FREIGHT', amount: '0.10', allocation: 'BY_VALUE' },
        { kind: 'CUSTOMS', amount: '0.10', allocation: 'BY_UNIT' },
      ],
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ id: string; items: Record<string, string>[] }>();
    expect(body.items.map((i) => [i.allocatedExtra, i.realUnitCost, i.location])).toEqual([
      // Mayor resto (ADR-004, C-4): flete 0,03 / 0,05 / 0,02 + aduana 0,06 / 0,03 / 0,01.
      ['0.09', '2.5225', 'Z-01'],
      ['0.08', '10.0400', 'Z-01'],
      ['0.03', '10.0300', 'Z-02'],
    ]);
    const [sum] = await f.q<{ total: string }>(
      'select sum(allocated_extra)::text as total from purchase_item where purchase_id = $1',
      [body.id],
    );
    expect(sum!.total).toBe('0.20');

    // Los avisos de margen solo los calcula el alta (S-27); la lectura devuelve lo registrado.
    const { marginWarnings, ...registered } = body as typeof body & { marginWarnings: unknown[] };
    expect(marginWarnings).toEqual([]);
    const again = await f.get(`/api/v1/compras/${body.id}`, admin);
    expect(again.json()).toEqual(registered);
    const [audit] = await f.q<{ action: string }>(
      "select action from audit_event where entity_type = 'purchase' and entity_id = $1",
      [body.id],
    );
    expect(audit!.action).toBe('purchase.created');
  });

  it('promedio ponderado con tres compras a distinto costo: 5 → 6 → 6,2222, con historial', async () => {
    const p = await newProduct();
    for (const [quantity, unitCost] of [
      ['10', '5'],
      ['5', '8'],
      ['3', '7.3333'],
    ] as const) {
      const res = await purchase(admin, {
        branchId: CENTRAL.id,
        items: [{ productId: p, quantity, unitCost, location: 'Z-10' }],
      });
      expect(res.statusCode).toBe(201);
    }
    const stock = await f.get(`/api/v1/stock?productId=${p}&branchId=${CENTRAL.id}`, admin);
    expect(stock.json<{ items: unknown[] }>().items).toEqual([
      expect.objectContaining({ quantity: '18', averageCost: '6.2222', location: 'Z-10' }),
    ]);
    const history = await f.q<{ new_average: string }>(
      'select new_average::text from cost_history where product_id = $1 order by created_at',
      [p],
    );
    expect(history.map((h) => h.new_average)).toEqual(['5.000000', '6.000000', '6.222200']);
  });

  it('compra tras salidas: el promedio pondera el saldo que queda (6 a 5 + 6 a 8 = 6,5)', async () => {
    const p = await newProduct();
    await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '10', unitCost: '5', location: 'Z-20' }],
    });
    const actor = await f.q<{ id: string }>("select id from app_user where username = 'admin'");
    await db().transaction((tx) =>
      stockService().recordMovement(tx, {
        organizationId: ORG,
        branchId: CENTRAL.id,
        productId: p,
        type: 'SALE_EXIT',
        quantity: '4',
        reason: 'Venta de prueba',
        userId: actor[0]!.id,
      }),
    );
    await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '6', unitCost: '8' }],
    });
    const kardex = await f.get(`/api/v1/productos/${p}/kardex?branchId=${CENTRAL.id}`, admin);
    const body = kardex.json<{ stock: string; movements: Record<string, string>[] }>();
    expect(body.stock).toBe('12');
    expect(body.movements.map((m) => [m.type, m.quantity, m.unitCost])).toEqual([
      ['PURCHASE_ENTRY', '6', '8.0000'],
      ['SALE_EXIT', '-4', '5.0000'],
      ['PURCHASE_ENTRY', '10', '5.0000'],
    ]);
    const stock = await f.get(`/api/v1/stock?productId=${p}&branchId=${CENTRAL.id}`, admin);
    expect(stock.json<{ items: Record<string, string>[] }>().items[0]!.averageCost).toBe('6.5000');
  });

  it('dos salidas del último ítem a la vez: una pasa y la otra recibe INSUFFICIENT_STOCK', async () => {
    const p = await newProduct();
    await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '1', unitCost: '5', location: 'Z-30' }],
    });
    const [actor] = await f.q<{ id: string }>("select id from app_user where username = 'admin'");
    const exit = () =>
      db().transaction(async (tx) => {
        const moved = await stockService().recordMovement(tx, {
          organizationId: ORG,
          branchId: CENTRAL.id,
          productId: p,
          type: 'SALE_EXIT',
          quantity: '1',
          reason: 'Venta concurrente',
          userId: actor!.id,
        });
        // Mantiene la transacción abierta para que la otra salida tenga que esperar el cerrojo.
        await new Promise((resolve) => setTimeout(resolve, 200));
        return moved;
      });
    const results = await Promise.allSettled([exit(), exit()]);
    const failed = results.filter((r) => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(failed).toHaveLength(1);
    const reason = (failed[0] as PromiseRejectedResult).reason as PublicHttpError;
    expect(reason).toBeInstanceOf(PublicHttpError);
    expect(reason.code).toBe('INSUFFICIENT_STOCK');

    const [check] = await f.q<{ balance: string; movements: string }>(
      `select (select sum(quantity) from stock_balance where product_id = $1)::text as balance,
              (select sum(quantity) from stock_movement where product_id = $1)::text as movements`,
      [p],
    );
    expect(check).toEqual({ balance: '0.000', movements: '0.000' });
  });

  it('dos entradas a la vez se ponderan una después de la otra: el cerrojo protege el promedio', async () => {
    // Saldo 1 a 5. Entran 10 a 5 y 10 a 8 a la vez. En cualquier orden: 6,4286.
    //   10 a 5 primero: (1×5 + 10×5) / 11 = 5 → (11×5 + 10×8) / 21 = 135 / 21 = 6,428571… → 6,4286
    //   10 a 8 primero: (1×5 + 10×8) / 11 = 7,7273 → (11×7,7273 + 10×5) / 21 = 6,428586… → 6,4286
    // Sin cerrojo, las dos leerían saldo 1 a 5 y la última pisaría a la otra (5,0000 o 7,7273).
    const p = await newProduct();
    await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '1', unitCost: '5', location: 'Z-35' }],
    });
    const [actor] = await f.q<{ id: string }>("select id from app_user where username = 'admin'");
    const entry = (unitCost: string) =>
      db().transaction(async (tx) => {
        const moved = await stockService().recordMovement(tx, {
          organizationId: ORG,
          branchId: CENTRAL.id,
          productId: p,
          type: 'PURCHASE_ENTRY',
          quantity: '10',
          unitCost,
          reason: 'Entrada concurrente',
          userId: actor!.id,
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        return moved;
      });
    await Promise.all([entry('5'), entry('8')]);
    const stock = await f.get(`/api/v1/stock?productId=${p}&branchId=${CENTRAL.id}`, admin);
    expect(stock.json<{ items: Record<string, string>[] }>().items[0]).toMatchObject({
      quantity: '21',
      averageCost: '6.4286',
    });
  });

  describe('anulación de movimientos [SUPUESTO IC-11]', () => {
    const actorId = async () =>
      (await f.q<{ id: string }>("select id from app_user where username = 'admin'"))[0]!.id;
    const cancel = async (movementId: string, organizationId: string = ORG) => {
      const userId = await actorId();
      return db().transaction((tx) =>
        stockService().cancelMovement(tx, organizationId, movementId, 'Error de carga', userId),
      );
    };
    const sell = async (productId: string, quantity: string) => {
      const userId = await actorId();
      return db().transaction((tx) =>
        stockService().recordMovement(tx, {
          organizationId: ORG,
          branchId: CENTRAL.id,
          productId,
          type: 'SALE_EXIT',
          quantity,
          reason: 'Venta de prueba',
          userId,
        }),
      );
    };
    const buy = async (productId: string, quantity: string, unitCost: string) => {
      const res = await purchase(admin, {
        branchId: CENTRAL.id,
        items: [{ productId, quantity, unitCost, location: 'Z-90' }],
      });
      expect(res.statusCode).toBe(201);
      return res.json<{ items: { movementId: string }[] }>().items[0]!.movementId;
    };
    const position = async (productId: string) =>
      (await f.get(`/api/v1/stock?productId=${productId}&branchId=${CENTRAL.id}`, admin)).json<{
        items: Record<string, string>[];
      }>().items[0]!;

    it('anular una entrada sin movimientos en el medio vuelve al promedio de antes (5)', async () => {
      const p = await newProduct();
      await buy(p, '10', '5');
      const second = await buy(p, '10', '8');
      expect(await position(p)).toMatchObject({ quantity: '20', averageCost: '6.5000' });
      const cancelled = await cancel(second);
      expect(cancelled).toMatchObject({
        quantity: '-10',
        unitCost: '8.0000',
        averageCost: '5.0000',
      });
      expect(await position(p)).toMatchObject({ quantity: '10', averageCost: '5.0000' });
      const history = await f.q<{ new_average: string; quantity_in: string }>(
        'select new_average::text, quantity_in::text from cost_history where product_id = $1 order by created_at',
        [p],
      );
      expect(history.map((h) => [h.new_average, h.quantity_in])).toEqual([
        ['5.000000', '10.000'],
        ['6.500000', '10.000'],
        ['5.000000', '-10.000'],
      ]);
    });

    it('con una salida en el medio, retira a su costo: (15 × 6,5 − 10 × 8) / 5 = 3,5', async () => {
      const p = await newProduct();
      await buy(p, '10', '5');
      const second = await buy(p, '10', '8');
      await sell(p, '5');
      await cancel(second);
      expect(await position(p)).toMatchObject({ quantity: '5', averageCost: '3.5000' });
    });

    it('anular una salida la devuelve a su costo y el promedio no cambia', async () => {
      const p = await newProduct();
      await buy(p, '10', '5');
      await buy(p, '10', '8');
      const sale = await sell(p, '4');
      expect(sale.unitCost).toBe('6.5000');
      const back = await cancel(sale.movementId);
      expect(back).toMatchObject({ quantity: '4', unitCost: '6.5000', averageCost: '6.5000' });
      expect(await position(p)).toMatchObject({ quantity: '20', averageCost: '6.5000' });
    });

    it('si el saldo queda en 0, el promedio no cambia', async () => {
      const p = await newProduct();
      const only = await buy(p, '10', '5');
      await cancel(only);
      expect(await position(p)).toMatchObject({ quantity: '0', averageCost: '5.0000' });
    });

    it('si el promedio daría negativo, la anulación se rechaza y no queda nada escrito', async () => {
      // 10 a 12 y 10 a 2 → 20 a 7; salen 10 → 10 a 7 (70). Anular los 10 a 12: (70 − 120) / 0 → saldo 0,
      // así que se usa un saldo de 11: se compra 1 a 7 antes.
      const p = await newProduct();
      const expensive = await buy(p, '10', '12');
      await buy(p, '10', '2');
      await sell(p, '10');
      await buy(p, '1', '7');
      // Saldo 11 a 7 (77). Retirar 10 a 12 (120) daría (77 − 120) / 1 = −43.
      await expect(cancel(expensive)).rejects.toMatchObject({ code: 'COST_REVERSAL_IMPOSSIBLE' });
      expect(await position(p)).toMatchObject({ quantity: '11', averageCost: '7.0000' });
      const [count] = await f.q<{ n: string }>(
        "select count(*)::text as n from stock_movement where product_id = $1 and type = 'CANCELLATION'",
        [p],
      );
      expect(count!.n).toBe('0');
    });

    it('una anulación no se repite, no se anula y no deja el saldo negativo', async () => {
      const p = await newProduct();
      const entry = await buy(p, '10', '5');
      await sell(p, '8');
      // Quedan 2: anular la entrada de 10 dejaría −8.
      await expect(cancel(entry)).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
      const sale = (
        await f.q<{ id: string }>(
          "select id from stock_movement where product_id = $1 and type = 'SALE_EXIT'",
          [p],
        )
      )[0]!.id;
      const reversal = await cancel(sale);
      await expect(cancel(sale)).rejects.toMatchObject({ code: 'ALREADY_CANCELLED' });
      await expect(cancel(reversal.movementId)).rejects.toMatchObject({
        code: 'CANNOT_CANCEL_CANCELLATION',
      });
      // Un movimiento de otra organización no existe para esta.
      await expect(cancel(sale, f.otherOrgId)).rejects.toMatchObject({ status: 404 });
    });

    // Sin el cerrojo antes de mirar si ya está anulado, la segunda choca con stock_movement_reverses_uq
    // (500) al anular una salida, o con INSUFFICIENT_STOCK al anular una entrada, en vez de 409.
    it.each([
      ['una salida de venta', 'salida', '4'],
      ['una entrada de compra', 'entrada', '-10'],
    ])(
      'H3: dos anulaciones a la vez de %s: una pasa y la otra recibe 409',
      async (_, kind, quantity) => {
        const p = await newProduct();
        const bought = await buy(p, '10', '5');
        const movement = kind === 'entrada' ? bought : (await sell(p, '4')).movementId;
        const userId = await actorId();
        // La primera anula y deja su transacción abierta; la segunda empieza mientras tanto.
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        let firstDone!: () => void;
        const firstCancelled = new Promise<void>((resolve) => (firstDone = resolve));
        const first = db().transaction(async (tx) => {
          const result = await stockService().cancelMovement(tx, ORG, movement, 'Primera', userId);
          firstDone();
          await gate;
          return result;
        });
        await firstCancelled;
        const second = db().transaction((tx) =>
          stockService().cancelMovement(tx, ORG, movement, 'Segunda', userId),
        );
        const secondOutcome = second.then(
          () => 'resuelta',
          (error: unknown) => error,
        );
        // La segunda tiene que esperar a la primera (el cerrojo del producto), no adelantarse.
        await new Promise((resolve) => setTimeout(resolve, 300));
        release();
        await expect(first).resolves.toMatchObject({ quantity });
        const outcome = await secondOutcome;
        expect(outcome).toBeInstanceOf(PublicHttpError);
        expect(outcome).toMatchObject({ code: 'ALREADY_CANCELLED', status: 409 });
        const [count] = await f.q<{ n: string }>(
          'select count(*)::text as n from stock_movement where reverses_movement_id = $1',
          [movement],
        );
        expect(count!.n).toBe('1');
      },
    );
  });

  it('una compra con un producto en otra ubicación se rechaza entera (LOCATION_MISMATCH)', async () => {
    const [p, q] = [await newProduct(), await newProduct()];
    await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '1', unitCost: '5', location: 'Z-40' }],
    });
    const [before] = await f.q<{ n: string }>('select count(*)::text as n from purchase');
    const res = await purchase(admin, {
      branchId: CENTRAL.id,
      items: [
        { productId: q, quantity: '3', unitCost: '1', location: 'Z-41' },
        { productId: p, quantity: '1', unitCost: '5', location: 'Z-99' },
      ],
    });
    expect(f.errorShape(res)).toMatchObject({ status: 409, code: 'LOCATION_MISMATCH' });
    const [after] = await f.q<{ n: string }>('select count(*)::text as n from purchase');
    expect(after!.n).toBe(before!.n);
    const [qStock] = await f.q<{ n: string }>(
      'select count(*)::text as n from stock_movement where product_id = $1',
      [q],
    );
    expect(qStock!.n).toBe('0');
  });

  it('ajustes: motivo y permiso stock.ajustar, sin dejar negativo, ubicación y costo al dar de alta', async () => {
    const adjuster = await userWith(['stock.ver', 'stock.ajustar', 'compra.registrar_costo']);
    const noCostPermission = await userWith(['stock.ver', 'stock.ajustar']);
    const seller = (await f.login(DEV_SEED.users[1].username)).token;
    const p = await newProduct();
    const adjust = (token: string, body: Record<string, unknown>) =>
      f.request('POST', '/api/v1/stock/ajustes', token, body);

    expect(
      (await adjust(seller, { productId: p, branchId: SC1.id, quantity: '1', reason: 'Conteo' }))
        .statusCode,
    ).toBe(403);
    expect(
      f.errorShape(
        await adjust(adjuster, {
          productId: p,
          branchId: CENTRAL.id,
          quantity: '2',
          reason: 'Conteo',
        }),
      ),
    ).toMatchObject({ status: 422, code: 'LOCATION_REQUIRED' });
    expect(
      f.errorShape(
        await adjust(adjuster, {
          productId: p,
          branchId: CENTRAL.id,
          quantity: '2',
          reason: 'Conteo',
          location: 'Z-50',
        }),
      ),
    ).toMatchObject({ status: 422, code: 'COST_REQUIRED' });
    // Fijar un costo sin compra.registrar_costo: prohibido.
    expect(
      (
        await adjust(noCostPermission, {
          productId: p,
          branchId: CENTRAL.id,
          quantity: '2',
          reason: 'Conteo',
          location: 'Z-50',
          unitCost: '3.5',
        })
      ).statusCode,
    ).toBe(403);
    const ok = await adjust(adjuster, {
      productId: p,
      branchId: CENTRAL.id,
      quantity: '2',
      reason: 'Conteo inicial',
      location: 'Z-50',
      unitCost: '3.5',
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ quantity: '2', stockAfter: '2', location: 'Z-50' });
    expect(
      f.errorShape(
        await adjust(adjuster, {
          productId: p,
          branchId: CENTRAL.id,
          quantity: '-3',
          reason: 'Rotura',
        }),
      ),
    ).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK' });
    // Con promedio ya fijado, un ajuste no puede traer su propio costo.
    expect(
      f.errorShape(
        await adjust(adjuster, {
          productId: p,
          branchId: CENTRAL.id,
          quantity: '1',
          reason: 'Conteo',
          unitCost: '999',
        }),
      ),
    ).toMatchObject({ status: 422, code: 'COST_NOT_ALLOWED' });
    // Una sucursal donde no tiene el permiso (su rol es de la central): no existe para él.
    expect(
      (
        await adjust(noCostPermission, {
          productId: p,
          branchId: SC1.id,
          quantity: '1',
          reason: 'Conteo',
        })
      ).statusCode,
    ).toBe(404);

    const audits = await f.q<{ action: string; reason: string }>(
      "select action, reason from audit_event where action = 'stock.adjusted' and branch_id = $1",
      [CENTRAL.id],
    );
    expect(audits).toEqual([{ action: 'stock.adjusted', reason: 'Conteo inicial' }]);
  });

  it('con compra.registrar_costo ve el costo real de su compra, y ningún costo fuera de ella (CLAUDE.md §4, C-7)', async () => {
    const buyer = await userWith([
      'stock.ver',
      'compra.crear',
      'compra.registrar_costo',
      'compra.confirmar',
      'compra.recepcionar',
    ]);
    const p = await newProduct();
    const created = await purchase(buyer, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '4', unitCost: '10', location: 'Z-61' }],
      extraCosts: [{ kind: 'FREIGHT', amount: '2.00', allocation: 'BY_VALUE' }],
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json<{ items: { realUnitCost?: string }[] }>().items[0]!.realUnitCost).toBe(
      '10.5000',
    );
    const again = await f.get(`/api/v1/compras/${created.json<{ id: string }>().id}`, buyer);
    expect(costKeysIn(again.json()).sort()).toEqual([
      'allocatedExtra',
      'extraCosts',
      'realUnitCost',
      'unitCost',
    ]);
    // Fuera de la compra, el costo sigue pidiendo producto.ver_costo.
    for (const res of [
      await f.get(`/api/v1/stock?productId=${p}`, buyer),
      await f.get(`/api/v1/productos/${p}/kardex?branchId=${CENTRAL.id}`, buyer),
    ]) {
      expect(res.statusCode, res.body).toBeLessThan(300);
      expect(costKeysIn(res.json())).toEqual([]);
    }
  });

  it('sin producto.ver_costo no viaja ningún costo, en ninguna respuesta', async () => {
    const employee = await userWith([
      'stock.ver',
      'stock.ajustar',
      'compra.crear',
      'compra.recepcionar',
    ]);
    const p = await newProduct();
    const created = await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '5', unitCost: '4.25', location: 'Z-60' }],
      extraCosts: [{ kind: 'OTHER', amount: '1.00', allocation: 'BY_UNIT' }],
    });
    const purchaseId = created.json<{ id: string }>().id;
    expect(costKeysIn(created.json())).not.toHaveLength(0);

    const responses = [
      await f.get(`/api/v1/compras/${purchaseId}`, employee),
      await f.get(`/api/v1/stock?productId=${p}`, employee),
      await f.get(`/api/v1/stock?productId=${p}&branchId=${CENTRAL.id}`, employee),
      await f.get(`/api/v1/productos/${p}/kardex?branchId=${CENTRAL.id}`, employee),
      await f.request('POST', '/api/v1/stock/ajustes', employee, {
        productId: p,
        branchId: CENTRAL.id,
        quantity: '-1',
        reason: 'Rotura',
      }),
    ];
    for (const res of responses) {
      expect(res.statusCode).toBeLessThan(300);
      expect(costKeysIn(res.json())).toEqual([]);
    }
    // El mismo GET con el ADMIN sí trae los costos.
    const adminView = await f.get(`/api/v1/compras/${purchaseId}`, admin);
    expect(costKeysIn(adminView.json()).sort()).toEqual([
      'allocatedExtra',
      'extraCosts',
      'realUnitCost',
      'unitCost',
    ]);
  });

  it('compras: sin compra.crear, compra.registrar_costo o compra.confirmar, 403', async () => {
    const p = await newProduct();
    const body = {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '1', unitCost: '1', location: 'Z-70' }],
    };
    const seller = (await f.login(DEV_SEED.users[1].username)).token;
    expect((await purchase(seller, body)).statusCode).toBe(403);
    const receiver = await userWith(['compra.crear', 'compra.recepcionar']);
    expect((await purchase(receiver, body)).statusCode).toBe(403);
    const withoutConfirm = await userWith([
      'compra.crear',
      'compra.recepcionar',
      'compra.registrar_costo',
    ]);
    expect((await purchase(withoutConfirm, body)).statusCode).toBe(403);
    // Con los cuatro permisos (y sin ser ADMIN), la compra pasa.
    const buyer = await userWith([
      'compra.crear',
      'compra.recepcionar',
      'compra.registrar_costo',
      'compra.confirmar',
    ]);
    expect((await purchase(buyer, body)).statusCode).toBe(201);
  });

  it('el stock se consulta en todas las sucursales que el usuario puede ver, no solo en la central', async () => {
    const p = await newProduct();
    await purchase(admin, {
      branchId: CENTRAL.id,
      items: [{ productId: p, quantity: '2', unitCost: '1', location: 'Z-80' }],
    });
    await purchase(admin, {
      branchId: SC1.id,
      items: [{ productId: p, quantity: '7', unitCost: '1', location: 'A-1' }],
    });
    const all = await f.get(`/api/v1/stock?productId=${p}`, admin);
    expect(
      all
        .json<{ items: Record<string, string>[] }>()
        .items.map((i) => [i.branchId, i.quantity, i.location])
        .sort(),
    ).toEqual(
      [
        [CENTRAL.id, '2', 'Z-80'],
        [SC1.id, '7', 'A-1'],
      ].sort(),
    );
    // Un usuario de la central no ve la otra sucursal.
    const centralOnly = await userWith(['stock.ver']);
    const mine = await f.get(`/api/v1/stock?productId=${p}`, centralOnly);
    expect(mine.json<{ items: Record<string, string>[] }>().items.map((i) => i.branchId)).toEqual([
      CENTRAL.id,
    ]);
  });
});
