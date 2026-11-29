// Configuración de la organización que el ADMIN cambia sin tocar código (CLAUDE.md §3): tasas de IVA
// e IT versionadas con fecha de vigencia (ADR-015, tabla tax_rule) y tipo de cambio de referencia
// (organization_setting). Cada cambio queda en la auditoría con su motivo.
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

interface TaxVersion {
  iva: string;
  it: string;
  validFrom: string;
}
interface Taxes {
  iva: string;
  it: string;
  isDefault: boolean;
  validFrom: string | null;
  scheduled: TaxVersion | null;
  history: (TaxVersion & { reason: string; cancelled: boolean })[];
}
interface ExchangeRate {
  currency: 'USD';
  rate: string | null;
  updatedAt: string | null;
}

describe('configuración: impuestos y tipo de cambio', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;

  const taxEvents = () =>
    f.q<{ action: string; after: unknown; reason: string | null }>(
      `select action, after, reason from audit_event
       where entity_type = 'tax_rule' order by occurred_at, id`,
    );
  const taxRows = () =>
    f.q<{ name: string; rate: string; active: boolean; cancel_reason: string | null }>(
      'select name, rate, active, cancel_reason from tax_rule order by valid_from, name',
    );
  const putTaxes = (body: Record<string, unknown>) =>
    f.request('PUT', '/api/v1/configuracion/impuestos', admin, body);
  const inSeconds = (s: number) => new Date(Date.now() + s * 1000).toISOString();

  let productId: string;
  let branchToken: string;
  const quoteNow = async () => {
    const res = await f.request('POST', '/api/v1/cotizaciones', branchToken, {
      lines: [{ productId, quantity: 1 }],
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string; ivaRate: string; itRate: string }>();
  };
  const sellNow = async () => {
    const res = await f.request('POST', '/api/v1/ventas', branchToken, {
      lines: [{ productId, quantity: 1 }],
      payment: { method: 'CASH', amount: '200' },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string; lines: { ivaRate: string; itRate: string }[] }>();
  };

  it('prepara el ADMIN, un vendedor y un producto con stock y precio en SC1', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    const switched = await f.request('POST', '/api/v1/auth/active-branch', admin, {
      branchCode: SC1.code,
    });
    branchToken = switched.json<{ accessToken: string }>().accessToken;
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
    const product = await f.request('POST', '/api/v1/productos', branchToken, {
      name: 'Producto de impuestos',
      locations: [{ branchId: SC1.id, location: 'T-1' }],
    });
    productId = product.json<{ id: string }>().id;
    const bought = await f.request('POST', '/api/v1/compras', branchToken, {
      branchId: SC1.id,
      items: [{ productId, quantity: '20', unitCost: '40' }],
    });
    expect(bought.statusCode, bought.body).toBe(201);
    await f.request('POST', `/api/v1/productos/${productId}/precio`, branchToken, {
      price: '100',
    });
  });

  it('impuestos: sin vigencias, los de la decisión D-04 (IVA 13 %, IT 3 %) y marcados por defecto', async () => {
    const res = await f.request('GET', '/api/v1/configuracion/impuestos', admin);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Taxes>()).toEqual({
      iva: '0.1300',
      it: '0.0300',
      isDefault: true,
      validFrom: null,
      scheduled: null,
      history: [],
    });
  });

  it('impuestos: un cambio sin fecha rige desde ya, es una vigencia nueva auditada, y un valor igual no crea nada', async () => {
    const before = Date.now();
    const res = await putTaxes({ iva: '0.13', it: '0.04', reason: 'Cambio de alícuota del IT' });
    expect(res.statusCode, res.body).toBe(200);
    const view = res.json<Taxes>();
    expect(view).toMatchObject({ iva: '0.1300', it: '0.0400', isDefault: false, scheduled: null });
    expect(Date.parse(view.validFrom!)).toBeGreaterThanOrEqual(before - 1000);
    expect(view.history).toEqual([
      {
        iva: '0.1300',
        it: '0.0400',
        validFrom: view.validFrom,
        reason: 'Cambio de alícuota del IT',
        cancelled: false,
      },
    ]);
    expect(await taxRows()).toEqual([
      { name: 'IT', rate: '0.0400', active: true, cancel_reason: null },
      { name: 'IVA', rate: '0.1300', active: true, cancel_reason: null },
    ]);
    expect(await taxEvents()).toEqual([
      {
        action: 'tax_rule.created',
        after: { iva: '0.1300', it: '0.0400', validFrom: view.validFrom },
        reason: 'Cambio de alícuota del IT',
      },
    ]);
    const same = await putTaxes({ iva: '0.1300', it: '0.04', reason: 'otra vez' });
    expect(same.statusCode).toBe(200);
    expect(await taxRows()).toHaveLength(2);
    expect(await taxEvents()).toHaveLength(1);
  });

  it('impuestos: una vigencia en el pasado se rechaza (422); tasas inválidas o sin motivo: 422', async () => {
    const past = await putTaxes({
      iva: '0.13',
      it: '0.05',
      reason: 'retroactivo',
      validFrom: inSeconds(-3600),
    });
    expect(past.statusCode, past.body).toBe(422);
    expect(past.json<{ error: { code: string } }>().error.code).toBe('TAX_VALID_FROM_PAST');
    for (const body of [
      { iva: '1.2', it: '0.03', reason: 'x' },
      { iva: '0.13', it: '-0.01', reason: 'x' },
      { iva: '0.13', it: '0.03456', reason: 'x' },
      { iva: '0.6', it: '0.4', reason: 'x' },
      { iva: '0.13', it: '0.03' },
      { iva: '0.13', it: '0.03', reason: '   ' },
      { iva: '0.13', it: '0.03', reason: 'x', validFrom: '2030-01-01' },
      { iva: '0.13', it: '0.03', reason: 'x', validFrom: 'mañana' },
    ]) {
      const res = await putTaxes(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
    }
    expect(await taxRows()).toHaveLength(2);
  });

  it('impuestos: un cambio programado no rige antes de su fecha; hay uno solo a la vez y se anula con motivo', async () => {
    const tomorrow = inSeconds(86_400);
    const res = await putTaxes({
      iva: '0.13',
      it: '0.05',
      reason: 'Ley nueva',
      validFrom: tomorrow,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Taxes>()).toMatchObject({
      iva: '0.1300',
      it: '0.0400',
      scheduled: { iva: '0.1300', it: '0.0500', validFrom: tomorrow },
    });
    expect((await sellNow()).lines[0]).toMatchObject({ ivaRate: '0.1300', itRate: '0.0400' });

    const second = await putTaxes({
      iva: '0.13',
      it: '0.06',
      reason: 'otra',
      validFrom: inSeconds(2 * 86_400),
    });
    expect(second.statusCode, second.body).toBe(409);
    expect(second.json<{ error: { code: string } }>().error.code).toBe('TAX_CHANGE_SCHEDULED');

    const cancelUrl = '/api/v1/configuracion/impuestos/programado/anular';
    expect((await f.request('POST', cancelUrl, admin, {})).statusCode).toBe(422);
    const cancelled = await f.request('POST', cancelUrl, admin, { reason: 'Se postergó la ley' });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json<Taxes>()).toMatchObject({ it: '0.0400', scheduled: null });
    expect(cancelled.json<Taxes>().history[0]).toMatchObject({ it: '0.0500', cancelled: true });
    expect((await taxRows()).filter((r) => !r.active)).toEqual([
      { name: 'IT', rate: '0.0500', active: false, cancel_reason: 'Se postergó la ley' },
      { name: 'IVA', rate: '0.1300', active: false, cancel_reason: 'Se postergó la ley' },
    ]);
    expect((await taxEvents()).map((e) => [e.action, e.reason])).toEqual([
      ['tax_rule.created', 'Cambio de alícuota del IT'],
      ['tax_rule.created', 'Ley nueva'],
      ['tax_rule.cancelled', 'Se postergó la ley'],
    ]);
    const none = await f.request('POST', cancelUrl, admin, { reason: 'otra vez' });
    expect(none.statusCode).toBe(404);
  });

  it('impuestos: la base no deja editar ni borrar una vigencia, ni anular una que ya empezó', async () => {
    for (const statement of [
      "update tax_rule set rate = 0.9 where active and name = 'IT'",
      "update tax_rule set valid_from = valid_from + interval '1 day' where active",
      `update tax_rule set active = false, cancelled_at = now(), cancel_reason = 'x',
         cancelled_by_user_id = created_by_user_id where active`,
      'delete from tax_rule',
    ]) {
      await expect(f.q(statement), statement).rejects.toThrow(/tax_rule/);
    }
    expect((await taxRows()).filter((r) => r.active)).toHaveLength(2);
  });

  it('impuestos: cada venta y cotización congela la tasa vigente en su momento, también al convertir', async () => {
    const quoteBefore = await quoteNow();
    const saleBefore = await sellNow();
    expect(quoteBefore).toMatchObject({ ivaRate: '0.1300', itRate: '0.0400' });
    expect(saleBefore.lines[0]).toMatchObject({ ivaRate: '0.1300', itRate: '0.0400' });

    const startsAt = inSeconds(2);
    const res = await putTaxes({
      iva: '0.13',
      it: '0.05',
      reason: 'Cambio programado',
      validFrom: startsAt,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((await sellNow()).lines[0]).toMatchObject({ itRate: '0.0400' });
    await sleep(Math.max(0, Date.parse(startsAt) - Date.now()) + 300);

    const after = await sellNow();
    expect(after.lines[0]).toMatchObject({ ivaRate: '0.1300', itRate: '0.0500' });
    expect((await quoteNow()).itRate).toBe('0.0500');
    const view = await f.request('GET', '/api/v1/configuracion/impuestos', admin);
    expect(view.json<Taxes>()).toMatchObject({
      it: '0.0500',
      validFrom: startsAt,
      scheduled: null,
    });

    // Lo ya registrado no cambia.
    const oldSale = await f.request('GET', `/api/v1/ventas/${saleBefore.id}`, branchToken);
    expect(oldSale.json<{ lines: { itRate: string }[] }>().lines[0]!.itRate).toBe('0.0400');
    const oldQuote = await f.request('GET', `/api/v1/cotizaciones/${quoteBefore.id}`, branchToken);
    expect(oldQuote.json<{ itRate: string }>().itRate).toBe('0.0400');
    // Convertida hoy, la cotización vieja da una venta con la tasa de hoy; la cotización no cambia.
    const converted = await f.request(
      'POST',
      `/api/v1/cotizaciones/${quoteBefore.id}/convertir`,
      branchToken,
      { payment: { method: 'CASH', amount: '200' } },
    );
    expect(converted.statusCode, converted.body).toBe(201);
    expect(converted.json<{ lines: { itRate: string }[] }>().lines[0]!.itRate).toBe('0.0500');
    const quoteNowRead = await f.request(
      'GET',
      `/api/v1/cotizaciones/${quoteBefore.id}`,
      branchToken,
    );
    expect(quoteNowRead.json<{ itRate: string }>().itRate).toBe('0.0400');
  });

  it('tipo de cambio: sin cargar es nulo; se fija con 4 decimales y se audita', async () => {
    const empty = await f.request('GET', '/api/v1/configuracion/tipo-cambio', admin);
    expect(empty.json<ExchangeRate>()).toEqual({ currency: 'USD', rate: null, updatedAt: null });
    const res = await f.request('PUT', '/api/v1/configuracion/tipo-cambio', admin, {
      rate: '6.96',
      reason: 'Oficial de noviembre',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<ExchangeRate>()).toMatchObject({ currency: 'USD', rate: '6.9600' });
    const events = await f.q<{ after: unknown }>(
      "select after from audit_event where action = 'setting.changed' and after->>'key' = 'purchases.exchange_rate'",
    );
    expect(events).toEqual([
      { after: { key: 'purchases.exchange_rate', value: { currency: 'USD', rate: '6.9600' } } },
    ]);
    for (const rate of ['0', '-1', 'abc', '6.12345', '100000']) {
      const bad = await f.request('PUT', '/api/v1/configuracion/tipo-cambio', admin, {
        rate,
        reason: 'x',
      });
      expect(bad.statusCode, rate).toBe(422);
    }
  });

  it('sin configuracion.gestionar ni tipo_cambio.gestionar: 403', async () => {
    for (const [method, url] of [
      ['GET', '/api/v1/configuracion/impuestos'],
      ['PUT', '/api/v1/configuracion/impuestos'],
      ['POST', '/api/v1/configuracion/impuestos/programado/anular'],
      ['GET', '/api/v1/configuracion/tipo-cambio'],
      ['PUT', '/api/v1/configuracion/tipo-cambio'],
    ] as const) {
      const res = await f.request(method, url, seller, {
        iva: '0.1',
        it: '0.1',
        rate: '1',
        reason: 'x',
      });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});
