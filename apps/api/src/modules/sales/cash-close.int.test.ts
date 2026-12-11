// Cierre de caja real (contra la API y PostgreSQL): el efectivo contado, la diferencia con el
// esperado y el motivo quedan en un cierre inmutable. Corregirlo es registrar otro cierre que apunta
// al anterior. Pide caja.cerrar en la sucursal. Las devoluciones registran cómo se reintegró el
// dinero, y solo las de efectivo bajan el efectivo esperado.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

interface CashCloseView {
  id: string;
  branchId: string;
  businessDate: string;
  expectedCash: string;
  countedCash: string;
  difference: string;
  reason: string | null;
  closedBy: string;
  closedAt: string;
  supersedesId: string | null;
}

interface Report {
  cashClose: {
    byMethod: { method: string; net: string; refunds: string }[];
    refunds: { count: number; total: string };
    expectedCash: string;
    close: (CashCloseView & { changedSinceClose: boolean }) | null;
  };
}

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());

describe('cierre de caja y reintegro de devoluciones', () => {
  const f = useIdorFixture();
  let sc1Admin: string;
  let sc2Admin: string;
  let seller: string;
  let reader: string;
  let productId = '';
  let firstClose: CashCloseView;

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
    return res.json<{ id: string; lines: { id: string }[] }>();
  };
  const placeIn = async (branchId: string) => {
    const [place] = await f.q<{ location_id: string }>(
      'select location_id from product_branch where product_id = $1 and branch_id = $2',
      [productId, branchId],
    );
    return place!.location_id;
  };
  const giveBack = (
    token: string,
    sale: { id: string; lines: { id: string }[] },
    body: Record<string, unknown>,
  ) =>
    f.request('POST', `/api/v1/ventas/${sale.id}/devolver`, token, {
      items: [{ saleItemId: sale.lines[0]!.id, quantity: 1 }],
      reason: 'no era el modelo',
      branchId: SC1.id,
      ...body,
    });
  const close = (token: string, body: Record<string, unknown>) =>
    f.request('POST', '/api/v1/caja/cierres', token, body);
  const report = async (token: string, query = '') => {
    const res = await f.request('GET', `/api/v1/reportes/ventas-del-dia${query}`, token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Report>();
  };

  it('prepara: ventas en efectivo y QR en SC1, y una venta en SC2', async () => {
    sc1Admin = await switched(SC1.code);
    sc2Admin = await switched(SC2.code);
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
    const created = await f.request('POST', '/api/v1/productos', sc1Admin, {
      name: 'Producto de la caja',
      locations: [
        { branchId: SC1.id, location: 'K-1' },
        { branchId: SC2.id, location: 'K-2' },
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
    await sell(sc2Admin, 1, 'CASH', '100');

    seller = (await f.login((await f.createSeller()).username)).token;
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) select organization_id, 'Lector de caja', 'ORGANIZATION' from branch where id = $1 returning id",
      [SC1.id],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'reporte.ver')", [
      role!.id,
    ]);
    reader = (await f.login((await f.createUser(role!.id, null)).username)).token;
  });

  it('la devolución exige el método de reintegro; solo la de efectivo baja el efectivo esperado', async () => {
    const cash = await sell(sc1Admin, 2, 'CASH', '250');
    const qr = await sell(sc1Admin, 1, 'QR', '100');
    const locationId = await placeIn(SC1.id);

    const missing = await giveBack(sc1Admin, qr, { locationId });
    expect(missing.statusCode, missing.body).toBe(422);
    const wrong = await giveBack(sc1Admin, qr, { locationId, refundMethod: 'CHEQUE' });
    expect(wrong.statusCode, wrong.body).toBe(422);

    const byQr = await giveBack(sc1Admin, qr, { locationId, refundMethod: 'QR' });
    expect(byQr.statusCode, byQr.body).toBe(200);
    expect(byQr.json<{ returns: { refundMethod: string }[] }>().returns).toMatchObject([
      { refundMethod: 'QR' },
    ]);
    const byCash = await giveBack(sc1Admin, cash, { locationId, refundMethod: 'CASH' });
    expect(byCash.statusCode, byCash.body).toBe(200);

    const { cashClose } = await report(sc1Admin);
    expect(cashClose.byMethod.map((m) => [m.method, m.net, m.refunds])).toEqual([
      ['CASH', '200.00', '100.00'],
      ['QR', '100.00', '100.00'],
      ['TRANSFER', '0.00', '0.00'],
      ['CARD', '0.00', '0.00'],
    ]);
    expect(cashClose.refunds).toEqual({ count: 2, total: '200.00' });
    // 200 cobrados en efectivo menos 100 devueltos en efectivo; la devolución por QR no sale de la caja.
    expect(cashClose.expectedCash).toBe('100.00');
    expect(cashClose.close).toBeNull();
    const [row] = await f.q<{ refund_method: string }>(
      'select refund_method from sale_return where refund_total > 0 order by created_at limit 1',
    );
    expect(row!.refund_method).toBe('QR');
  });

  it('sin caja.cerrar: 403, aunque vea el reporte o venda', async () => {
    for (const token of [seller, reader]) {
      const res = await close(token, { branchId: SC1.id, countedCash: '100' });
      expect(res.statusCode, res.body).toBe(403);
    }
  });

  it('la vista previa de la diferencia usa la cuenta del cierre, no escribe nada y pide caja.cerrar', async () => {
    const preview = (token: string, body: Record<string, unknown>) =>
      f.request('POST', '/api/v1/caja/diferencia', token, body);
    const before = await f.q<{ n: number }>('select count(*)::int n from cash_close');
    const res = await preview(sc1Admin, { countedCash: '90' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      expectedCash: '100.00',
      countedCash: '90.00',
      difference: '-10.00',
      reasonRequired: true,
    });
    expect((await preview(sc1Admin, { countedCash: '100' })).json()).toMatchObject({
      difference: '0.00',
      reasonRequired: false,
    });
    // Corregir un cierre siempre pide motivo, aunque no haya diferencia.
    expect(
      (await preview(sc1Admin, { countedCash: '100', correcting: true })).json(),
    ).toMatchObject({
      reasonRequired: true,
    });
    expect((await preview(sc1Admin, { countedCash: '10.123' })).statusCode).toBe(422);
    for (const token of [seller, reader]) {
      expect((await preview(token, { countedCash: '100' })).statusCode).toBe(403);
    }
    // No dejó cierres ni auditoría.
    expect(await f.q<{ n: number }>('select count(*)::int n from cash_close')).toEqual(before);
    expect(await f.q("select 1 from audit_event where entity_type = 'cash_close'")).toHaveLength(0);
  });

  it('con diferencia, el motivo es obligatorio; el cierre guarda esperado, contado y diferencia, y se audita', async () => {
    const noReason = await close(sc1Admin, { countedCash: '90' });
    expect(noReason.statusCode, noReason.body).toBe(422);
    expect(noReason.json<{ error: { code: string } }>().error.code).toBe(
      'CASH_CLOSE_REASON_REQUIRED',
    );
    for (const body of [
      { countedCash: '-1' },
      { countedCash: 'abc' },
      { countedCash: '10.123' },
      { countedCash: '10', fecha: '2999-01-01' },
      { countedCash: '10', fecha: '2026-13-40' },
    ]) {
      expect((await close(sc1Admin, body)).statusCode, JSON.stringify(body)).toBe(422);
    }

    const res = await close(sc1Admin, { countedCash: '90', reason: 'faltan 10 Bs del cambio' });
    expect(res.statusCode, res.body).toBe(201);
    firstClose = res.json<CashCloseView>();
    expect(firstClose).toMatchObject({
      branchId: SC1.id,
      businessDate: today(),
      expectedCash: '100.00',
      countedCash: '90.00',
      difference: '-10.00',
      reason: 'faltan 10 Bs del cambio',
      supersedesId: null,
    });
    const events = await f.q<{ action: string; reason: string | null; after: unknown }>(
      "select action, reason, after from audit_event where entity_type = 'cash_close' order by occurred_at",
    );
    expect(events).toEqual([
      {
        action: 'cash.closed',
        reason: 'faltan 10 Bs del cambio',
        after: {
          branchId: SC1.id,
          businessDate: today(),
          expectedCash: '100.00',
          countedCash: '90.00',
          difference: '-10.00',
          supersedesId: null,
        },
      },
    ]);
  });

  it('sin diferencia no hace falta motivo; un día se cierra una sola vez', async () => {
    const sc2 = await close(sc2Admin, { countedCash: '100' });
    expect(sc2.statusCode, sc2.body).toBe(201);
    expect(sc2.json<CashCloseView>()).toMatchObject({
      branchId: SC2.id,
      difference: '0.00',
      reason: null,
    });
    const again = await close(sc1Admin, { countedCash: '100', reason: 'otra vez' });
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json<{ error: { code: string } }>().error.code).toBe('CASH_ALREADY_CLOSED');
  });

  it('corregir es otro cierre que apunta al vigente, con motivo; el reemplazado ya no se corrige', async () => {
    const noReason = await close(sc1Admin, { countedCash: '100', supersedesId: firstClose.id });
    expect(noReason.statusCode, noReason.body).toBe(422);
    const fixed = await close(sc1Admin, {
      countedCash: '100',
      reason: 'se encontraron los 10 Bs',
      supersedesId: firstClose.id,
    });
    expect(fixed.statusCode, fixed.body).toBe(201);
    expect(fixed.json<CashCloseView>()).toMatchObject({
      difference: '0.00',
      supersedesId: firstClose.id,
    });
    const stale = await close(sc1Admin, {
      countedCash: '95',
      reason: 'otra corrección',
      supersedesId: firstClose.id,
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json<{ error: { code: string } }>().error.code).toBe('CASH_CLOSE_SUPERSEDED');
    const foreign = await close(sc2Admin, {
      branchId: SC2.id,
      countedCash: '100',
      reason: 'de otra sucursal',
      supersedesId: fixed.json<CashCloseView>().id,
    });
    expect(foreign.statusCode, foreign.body).toBe(409);

    const { cashClose } = await report(reader, `?branchId=${SC1.id}`);
    expect(cashClose.close).toMatchObject({
      id: fixed.json<CashCloseView>().id,
      countedCash: '100.00',
      supersedesId: firstClose.id,
      changedSinceClose: false,
    });
  });

  it('una venta después del cierre no lo cambia: el reporte avisa que el esperado de hoy ya no coincide', async () => {
    await sell(sc1Admin, 1, 'CASH', '100');
    const { cashClose } = await report(sc1Admin);
    expect(cashClose.expectedCash).toBe('200.00');
    expect(cashClose.close).toMatchObject({ expectedCash: '100.00', changedSinceClose: true });
  });

  it('la base no deja editar ni borrar un cierre, ni dos cierres originales del mismo día', async () => {
    for (const statement of ['update cash_close set counted_cash = 0', 'delete from cash_close']) {
      await expect(f.q(statement), statement).rejects.toThrow(/cash_close/);
    }
    await expect(
      f.q(
        `insert into cash_close (organization_id, branch_id, business_date, expected_cash,
           counted_cash, difference, closed_by_user_id)
         select organization_id, branch_id, business_date, 0, 0, 0, closed_by_user_id
         from cash_close where supersedes_id is null and branch_id = $1`,
        [SC1.id],
      ),
    ).rejects.toThrow(/cash_close_original_uq/);
  });

  it('sin sucursal activa hay que elegirla; el permiso se pide en la sucursal elegida; no se cierra un día futuro', async () => {
    // Un cajero con caja.cerrar solo en SC1 (rol de sucursal).
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Cajero SC1', 'BRANCH') returning id",
      [DEV_SEED.organization.id],
    );
    await f.q("insert into role_permission (role_id, permission_key) values ($1, 'caja.cerrar')", [
      role!.id,
    ]);
    const cashier = (await f.login((await f.createUser(role!.id, SC1.id)).username)).token;
    const preview = (token: string, body: Record<string, unknown>) =>
      f.request('POST', '/api/v1/caja/diferencia', token, body);

    // Sin sucursal en el cuerpo ni sucursal activa: 422 en la vista previa y en el cierre.
    const noBranch = await f.adminToken();
    for (const res of [
      await preview(noBranch, { countedCash: '10' }),
      await close(noBranch, { countedCash: '10' }),
    ]) {
      expect(res.statusCode, res.body).toBe(422);
      expect(res.body).toContain('ACTIVE_BRANCH_REQUIRED');
    }

    // El permiso vale en SC1 y no en SC2, aunque el cuerpo lo pida explícito.
    expect((await preview(cashier, { branchId: SC1.id, countedCash: '10' })).statusCode).toBe(200);
    expect((await preview(cashier, { branchId: SC2.id, countedCash: '10' })).statusCode).toBe(403);
    expect((await close(cashier, { branchId: SC2.id, countedCash: '10' })).statusCode).toBe(403);

    // Un día que todavía no llegó no se cierra (mañana, en hora de Bolivia).
    const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
    const future = await close(sc1Admin, {
      branchId: SC1.id,
      fecha: tomorrow,
      countedCash: '0',
      reason: 'prueba de fecha futura',
    });
    expect(future.statusCode, future.body).toBe(422);
    expect(future.body).toContain('CASH_CLOSE_FUTURE_DATE');
  });
});
