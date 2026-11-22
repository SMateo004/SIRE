// Configuración de la organización que el ADMIN cambia sin tocar código (CLAUDE.md §3): tasas de IVA
// e IT y tipo de cambio de referencia. Se guardan en organization_setting y cada cambio queda en la
// auditoría con su motivo.
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

interface Taxes {
  iva: string;
  it: string;
  isDefault: boolean;
  updatedAt: string | null;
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
    f.q<{ before: unknown; after: unknown; reason: string | null }>(
      `select before, after, reason from audit_event
       where action = 'setting.changed' and after->>'key' = $1 order by occurred_at`,
      ['sales.taxes'],
    );

  it('prepara el ADMIN y un vendedor', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
  });

  it('impuestos: sin configurar, los de la decisión D-04 (IVA 13 %, IT 3 %) y marcados por defecto', async () => {
    const res = await f.request('GET', '/api/v1/configuracion/impuestos', admin);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Taxes>()).toEqual({
      iva: '0.1300',
      it: '0.0300',
      isDefault: true,
      updatedAt: null,
    });
  });

  it('impuestos: se cambian con motivo, quedan en la auditoría y un valor igual no se audita', async () => {
    const put = (body: Record<string, unknown>) =>
      f.request('PUT', '/api/v1/configuracion/impuestos', admin, body);
    const res = await put({ iva: '0.13', it: '0.04', reason: 'Cambio de alícuota del IT' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Taxes>()).toMatchObject({ iva: '0.1300', it: '0.0400', isDefault: false });
    expect(await taxEvents()).toEqual([
      {
        before: null,
        after: { key: 'sales.taxes', value: { iva: '0.1300', it: '0.0400' } },
        reason: 'Cambio de alícuota del IT',
      },
    ]);
    expect((await put({ iva: '0.1300', it: '0.04', reason: 'otra vez' })).statusCode).toBe(200);
    expect(await taxEvents()).toHaveLength(1);
  });

  it('impuestos: la venta usa las tasas guardadas', async () => {
    const product = await f.request('POST', '/api/v1/productos', admin, {
      name: 'Producto de impuestos',
      locations: [{ branchId: SC1.id, location: 'T-1' }],
    });
    const productId = product.json<{ id: string }>().id;
    await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, { price: '100' });
    const switched = await f.request('POST', '/api/v1/auth/active-branch', admin, {
      branchCode: SC1.code,
    });
    const token = switched.json<{ accessToken: string }>().accessToken;
    const quote = await f.request('POST', '/api/v1/cotizaciones', token, {
      lines: [{ productId, quantity: 1 }],
    });
    expect(quote.statusCode, quote.body).toBe(201);
    expect(quote.json<{ ivaRate: string; itRate: string }>()).toMatchObject({
      ivaRate: '0.1300',
      itRate: '0.0400',
    });
  });

  it('impuestos: tasas fuera de rango, que suman 100 % o más, o sin motivo: 422', async () => {
    for (const body of [
      { iva: '1.2', it: '0.03', reason: 'x' },
      { iva: '0.13', it: '-0.01', reason: 'x' },
      { iva: '0.13', it: '0.03456', reason: 'x' },
      { iva: '0.6', it: '0.4', reason: 'x' },
      { iva: '0.13', it: '0.03' },
      { iva: '0.13', it: '0.03', reason: '   ' },
    ]) {
      const res = await f.request('PUT', '/api/v1/configuracion/impuestos', admin, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
    }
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
