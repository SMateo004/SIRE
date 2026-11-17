import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

// Restricciones de la migración 0014 (inventario y compras), probadas como app_rw: lo que la base
// garantiza aunque el servicio tenga un error.
describe('esquema de inventario', () => {
  let db: TestDatabase;
  let rw: pg.Client;
  let rw2: pg.Client;
  let org: string;
  let branchId: string;
  let otherBranchId: string;
  let userId: string;
  let productId: string;
  let locationId: string;
  let sequence = 0;

  const one = async <T>(client: pg.Client, text: string, values: unknown[] = []) =>
    (await client.query(text, values)).rows[0] as T;

  const move = (
    quantity: string,
    type = quantity.startsWith('-') ? 'SALE_EXIT' : 'PURCHASE_ENTRY',
    client = rw,
    extra: { reverses?: string } = {},
  ) =>
    client.query<{ id: string }>(
      `insert into stock_movement
         (organization_id, branch_id, product_id, location_id, type, quantity, unit_cost, reason,
          reverses_movement_id, user_id)
       values ($1, $2, $3, $4, $5, $6, '5', 'prueba', $7, $8) returning id`,
      [org, branchId, productId, locationId, type, quantity, extra.reverses ?? null, userId],
    );

  const balance = async () =>
    (
      await one<{ quantity: string } | undefined>(
        rw,
        'select quantity from stock_balance where product_id = $1 and branch_id = $2',
        [productId, branchId],
      )
    )?.quantity;

  const sqlState = async (promise: Promise<unknown>): Promise<string | undefined> => {
    try {
      await promise;
      return undefined;
    } catch (error) {
      return (error as { code?: string }).code;
    }
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    await db.migrate();
    rw = await db.connect('app_rw');
    rw2 = await db.connect('app_rw');
  });

  beforeEach(async () => {
    org = (
      await one<{ id: string }>(rw, 'insert into organization (name) values ($1) returning id', [
        `Org ${++sequence}`,
      ])
    ).id;
    branchId = (
      await one<{ id: string }>(
        rw,
        "insert into branch (organization_id, code, name) values ($1, 'C', 'Central') returning id",
        [org],
      )
    ).id;
    otherBranchId = (
      await one<{ id: string }>(
        rw,
        "insert into branch (organization_id, code, name) values ($1, 'S2', 'Otra') returning id",
        [org],
      )
    ).id;
    userId = (
      await one<{ id: string }>(
        rw,
        `insert into app_user (organization_id, username, full_name, password_hash, status)
         values ($1, $2, 'Usuario de prueba', 'x', 'ACTIVE') returning id`,
        [org, `u${sequence}`],
      )
    ).id;
    productId = (
      await one<{ id: string }>(
        rw,
        "insert into product (organization_id, sku, name) values ($1, 'P-1', 'Filtro ficticio') returning id",
        [org],
      )
    ).id;
    locationId = (
      await one<{ id: string }>(
        rw,
        "insert into location (organization_id, branch_id, code) values ($1, $2, 'Z-01') returning id",
        [org, branchId],
      )
    ).id;
  });

  afterAll(async () => {
    await rw?.end();
    await rw2?.end();
    await db?.container.stop();
  });

  it('el saldo es la suma de los movimientos y lo escribe solo el trigger', async () => {
    await move('10');
    await move('-4');
    await move('3', 'ADJUSTMENT');
    await move('-2', 'ADJUSTMENT');
    expect(await balance()).toBe('7.000');
    const sum = await one<{ sum: string }>(
      rw,
      'select sum(quantity) as sum from stock_movement where product_id = $1',
      [productId],
    );
    expect(sum.sum).toBe('7.000');
  });

  it('la aplicación no puede escribir saldos ni cambiar o borrar movimientos', async () => {
    const { rows } = await move('5');
    expect(
      await sqlState(
        rw.query('update stock_balance set quantity = 99 where product_id = $1', [productId]),
      ),
    ).toBe('42501');
    expect(
      await sqlState(
        rw.query(
          `insert into stock_balance (organization_id, product_id, branch_id, location_id, quantity)
           values ($1, $2, $3, $4, 1)`,
          [org, productId, branchId, locationId],
        ),
      ),
    ).toBe('42501');
    expect(
      await sqlState(
        rw.query("update stock_movement set reason = 'otra' where id = $1", [rows[0]!.id]),
      ),
    ).toBe('42501');
    expect(
      await sqlState(rw.query('delete from stock_movement where id = $1', [rows[0]!.id])),
    ).toBe('42501');
  });

  it('una salida que deja el saldo negativo falla, también la primera', async () => {
    expect(await sqlState(move('-1'))).toBe('23514');
    await move('2');
    expect(await sqlState(move('-3'))).toBe('23514');
    expect(await balance()).toBe('2.000');
  });

  it('dos salidas del último ítem a la vez: una pasa y la otra falla por la restricción', async () => {
    await move('1');
    await rw.query('begin');
    await rw2.query('begin');
    let second: Promise<string | undefined> | undefined;
    try {
      await move('-1', 'SALE_EXIT', rw);
      // La segunda transacción queda esperando el cerrojo de la fila de saldo.
      second = sqlState(move('-1', 'SALE_EXIT', rw2));
      await new Promise((resolve) => setTimeout(resolve, 300));
      await rw.query('commit');
      expect(await second).toBe('23514');
    } finally {
      await rw.query('rollback').catch(() => undefined);
      await second;
      await rw2.query('rollback');
    }
    expect(await balance()).toBe('0.000');
  });

  it('el signo depende del tipo y la anulación apunta a un movimiento', async () => {
    expect(await sqlState(move('-1', 'PURCHASE_ENTRY'))).toBe('23514');
    expect(await sqlState(move('1', 'SALE_EXIT'))).toBe('23514');
    expect(await sqlState(move('-1', 'RETURN'))).toBe('23514');
    expect(await sqlState(move('0', 'ADJUSTMENT'))).toBe('23514');
    expect(await sqlState(move('-1', 'CANCELLATION'))).toBe('23514');
    const { rows } = await move('4');
    await move('-4', 'CANCELLATION', rw, { reverses: rows[0]!.id });
    // Un movimiento se anula una sola vez.
    expect(await sqlState(move('4', 'PURCHASE_ENTRY'))).toBeUndefined();
    expect(await sqlState(move('-4', 'CANCELLATION', rw, { reverses: rows[0]!.id }))).toBe('23505');
  });

  it('un producto tiene una sola ubicación por sucursal, y de esa sucursal', async () => {
    await rw.query(
      'insert into product_branch (organization_id, product_id, branch_id, location_id) values ($1, $2, $3, $4)',
      [org, productId, branchId, locationId],
    );
    const another = await one<{ id: string }>(
      rw,
      "insert into location (organization_id, branch_id, code) values ($1, $2, 'Z-02') returning id",
      [org, branchId],
    );
    expect(
      await sqlState(
        rw.query(
          'insert into product_branch (organization_id, product_id, branch_id, location_id) values ($1, $2, $3, $4)',
          [org, productId, branchId, another.id],
        ),
      ),
    ).toBe('23505');
    // Ubicación de una sucursal, producto en otra: la FK compuesta lo rechaza.
    expect(
      await sqlState(
        rw.query(
          'insert into product_branch (organization_id, product_id, branch_id, location_id) values ($1, $2, $3, $4)',
          [org, productId, otherBranchId, locationId],
        ),
      ),
    ).toBe('23503');
  });

  it('el historial de costo debe ser del mismo producto y sucursal que su movimiento', async () => {
    const { rows } = await move('1');
    expect(
      await sqlState(
        rw.query(
          `insert into cost_history (organization_id, product_id, branch_id, movement_id, new_average,
             quantity_in, unit_cost_in, stock_before)
           values ($1, $2, $3, $4, 5, 1, 5, 0)`,
          [org, productId, otherBranchId, rows[0]!.id],
        ),
      ),
    ).toBe('23503');
  });

  it('el historial de costo y los ítems de compra son de solo inserción', async () => {
    const { rows } = await move('1');
    const history = await one<{ id: string }>(
      rw,
      `insert into cost_history (organization_id, product_id, branch_id, movement_id, new_average,
         quantity_in, unit_cost_in, stock_before)
       values ($1, $2, $3, $4, 5, 1, 5, 0) returning id`,
      [org, productId, branchId, rows[0]!.id],
    );
    expect(
      await sqlState(
        rw.query('update cost_history set new_average = 1 where id = $1', [history.id]),
      ),
    ).toBe('42501');
    expect(await sqlState(rw.query('delete from location where id = $1', [locationId]))).toBe(
      '42501',
    );
  });
});
