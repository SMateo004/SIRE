// Reglas de negocio que el dueño todavía no decidió (organization_setting): el ADMIN las cambia con
// motivo y queda en la auditoría. Cada una nace con el valor conservador (docs/decisiones-pendientes.md).
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

interface Rule {
  name: string;
  value: string;
  defaultValue: string;
  isDefault: boolean;
  options: { value: string; label: string }[];
}
interface ErrorBody {
  error: { code: string };
}

describe('reglas configurables', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  let branchToken: string;
  let productId: string;

  const rules = async () =>
    (await f.request('GET', '/api/v1/configuracion/reglas', admin)).json<Rule[]>();
  const put = (name: string, body: Record<string, unknown>) =>
    f.request('PUT', `/api/v1/configuracion/reglas/${name}`, admin, body);
  const sell = async () => {
    const res = await f.request('POST', '/api/v1/ventas', branchToken, {
      lines: [{ productId, quantity: 1 }],
      payment: { method: 'CASH', amount: '200' },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>();
  };

  it('prepara el ADMIN, un vendedor y un producto con costo 40 en SC1 (que no es la central)', async () => {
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
    const created = await f.request('POST', '/api/v1/productos', branchToken, {
      name: 'Producto de reglas',
      locations: [{ branchId: SC1.id, location: 'R-1' }],
    });
    productId = created.json<{ id: string }>().id;
    const bought = await f.request('POST', '/api/v1/compras', branchToken, {
      branchId: SC1.id,
      items: [{ productId, quantity: '20', unitCost: '40' }],
    });
    expect(bought.statusCode, bought.body).toBe(201);
    expect(
      (
        await f.request('POST', `/api/v1/productos/${productId}/precio`, branchToken, {
          price: '100',
        })
      ).statusCode,
    ).toBe(201);
  });

  it('GET: las cuatro reglas con su valor por defecto; sin configuracion.gestionar, 403', async () => {
    const list = await rules();
    expect(list.map((r) => [r.name, r.value, r.isDefault])).toEqual([
      ['marginScope', 'ANY_BRANCH', true],
      ['voidWindow', 'ANY_DATE', true],
      ['returnLocation', 'INDICATED', true],
      // H2: el valor más estricto.
      ['returnPermission', 'SALE_AND_RESTOCK_BRANCH', true],
    ]);
    expect(list.every((r) => r.options.length >= 2)).toBe(true);
    expect((await f.request('GET', '/api/v1/configuracion/reglas', seller)).statusCode).toBe(403);
    expect(
      (
        await f.request('PUT', '/api/v1/configuracion/reglas/voidWindow', seller, {
          value: 'SAME_DAY',
          reason: 'probando',
        })
      ).statusCode,
    ).toBe(403);
  });

  it('PUT: valor que no es opción, regla desconocida o sin motivo, 422 y nada cambia', async () => {
    for (const [name, body] of [
      ['voidWindow', { value: 'AYER', reason: 'x' }],
      ['voidWindow', { value: 'SAME_DAY' }],
      ['voidWindow', { value: 'SAME_DAY', reason: '' }],
      ['noExiste', { value: 'SAME_DAY', reason: 'x' }],
    ] as const) {
      expect((await put(name, body)).statusCode, `${name} ${JSON.stringify(body)}`).toBe(422);
    }
    expect((await rules()).find((r) => r.name === 'voidWindow')!.value).toBe('ANY_DATE');
  });

  it('PUT: cambia la regla, queda auditada con su motivo y un valor igual no audita de nuevo', async () => {
    const res = await put('voidWindow', {
      value: 'OPEN_CASH',
      reason: 'el dueño pidió cuidar el cierre',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Rule[]>().find((r) => r.name === 'voidWindow')).toMatchObject({
      value: 'OPEN_CASH',
      isDefault: false,
    });
    await put('voidWindow', { value: 'OPEN_CASH', reason: 'otra vez' });
    const events = await f.q<{ reason: string | null; after: { key: string; value: string } }>(
      "select reason, after from audit_event where action = 'setting.changed' and after->>'key' = 'sales.void_window'",
    );
    expect(events).toEqual([
      {
        reason: 'el dueño pidió cuidar el cierre',
        after: { key: 'sales.void_window', value: 'OPEN_CASH' },
      },
    ]);
  });

  it('anulación OPEN_CASH: con la caja del día cerrada no se anula; con ANY_DATE sí', async () => {
    const sale = await sell();
    const closed = await f.request('POST', '/api/v1/caja/cierres', branchToken, {
      countedCash: '0',
      reason: 'prueba de la regla',
    });
    expect(closed.statusCode, closed.body).toBe(201);
    const refused = await f.request('POST', `/api/v1/ventas/${sale.id}/anular`, branchToken, {
      reason: 'error al cobrar',
    });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json<ErrorBody>().error.code).toBe('SALE_VOID_WINDOW_CLOSED');
    const stillCompleted = await f.q<{ status: string }>('select status from sale where id = $1', [
      sale.id,
    ]);
    expect(stillCompleted).toEqual([{ status: 'COMPLETED' }]);

    await put('voidWindow', { value: 'ANY_DATE', reason: 'volver al valor por defecto' });
    const ok = await f.request('POST', `/api/v1/ventas/${sale.id}/anular`, branchToken, {
      reason: 'error al cobrar',
    });
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it('margen por sucursal: por defecto un precio bajo el mínimo en SC1 pide confirmar; con CENTRAL_ONLY no', async () => {
    // Costo 40, cargas 16 %: con 50 Bs el margen queda por debajo del 20 % mínimo.
    const first = await f.request('POST', `/api/v1/productos/${productId}/precio`, branchToken, {
      price: '50',
    });
    expect(first.statusCode, first.body).toBe(422);
    expect(first.json<ErrorBody>().error.code).toBe('PRICE_BELOW_MINIMUM');
    await put('marginScope', { value: 'CENTRAL_ONLY', reason: 'solo cuenta la central' });
    const second = await f.request('POST', `/api/v1/productos/${productId}/precio`, branchToken, {
      price: '50',
    });
    expect(second.statusCode, second.body).toBe(201);
  });
});
