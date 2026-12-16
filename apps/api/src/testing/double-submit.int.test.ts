// Doble envío (OLEADA 5): un doble clic en Cobrar, Registrar compra, Crear producto, Solicitar, Enviar y
// Recibir una transferencia, Aplicar un lote o Cerrar la caja nunca crea dos registros. La web manda
// una Idempotency-Key por intento; aquí se disparan DOS peticiones a la vez con la misma clave y se
// cuentan los registros en la base. La segunda recibe la misma respuesta que la primera.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { csvLine, utf8 } from './xlsx-builder.js';
import { SC1, SC2, useIdorFixture } from './idor-fixture.js';
import { PRODUCT_COLUMNS } from '../modules/catalog-import/internal/columns.js';

const IMPORT_ROW = (code: string) =>
  Buffer.from(
    utf8(
      [
        csvLine(PRODUCT_COLUMNS.map((c) => c.header)),
        csvLine(
          PRODUCT_COLUMNS.map(
            (c) =>
              ({
                internalCode: code,
                name: `Repuesto ${code}`,
                location: 'D-1',
                quantity: '4',
                unitCost: '10',
                currency: 'BOB',
              })[c.key as string] ?? '',
          ),
        ),
      ].join('\n'),
    ),
  );

describe('doble envío: dos peticiones simultáneas con la misma clave', () => {
  const f = useIdorFixture();
  let admin: string;
  let productId = '';

  const send = (token: string, url: string, body: unknown, key: string | null, method = 'POST') =>
    f.app.inject({
      method: method as 'POST',
      url,
      remoteAddress: f.nextIp(),
      headers: {
        authorization: `Bearer ${token}`,
        ...(key !== null && { 'idempotency-key': key }),
        'content-type': 'application/json',
      },
      payload: JSON.stringify(body),
    });
  /** Dos peticiones a la vez: las dos deben responder igual. */
  const twice = async (url: string, body: unknown, key = randomUUID(), token = admin) => {
    const [a, b] = await Promise.all([send(token, url, body, key), send(token, url, body, key)]);
    return { a, b, key };
  };
  const count = async (sql: string, values: unknown[] = []) =>
    Number((await f.q<{ n: string }>(sql, values))[0]!.n);

  it('prepara el ADMIN en SC1, la política de margen y un producto con stock y precio', async () => {
    const token = await f.adminToken();
    const switched = await f.request('POST', '/api/v1/auth/active-branch', token, {
      branchCode: SC1.code,
    });
    admin = switched.json<{ accessToken: string }>().accessToken;
    await f.q(
      "insert into margin_policy (organization_id, level, min_margin) select organization_id, 'GLOBAL', 0.2 from branch where id = $1",
      [SC1.id],
    );
    const created = await f.request('POST', '/api/v1/productos', admin, {
      name: 'Producto del doble envío',
      locations: [
        { branchId: SC1.id, location: 'D-1' },
        { branchId: SC2.id, location: 'D-2' },
      ],
    });
    expect(created.statusCode, created.body).toBe(201);
    productId = created.json<{ id: string }>().id;
    for (const branchId of [SC1.id, SC2.id]) {
      const bought = await f.request('POST', '/api/v1/compras', admin, {
        branchId,
        items: [{ productId, quantity: '50', unitCost: '40' }],
      });
      expect(bought.statusCode, bought.body).toBe(201);
    }
    await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, { price: '100' });
  });

  it('Cobrar: una venta, una salida de stock y la misma respuesta', async () => {
    const before = await count('select count(*) as n from sale');
    const movesBefore = await count(
      "select count(*) as n from stock_movement where product_id = $1 and type = 'SALE_EXIT'",
      [productId],
    );
    const { a, b } = await twice('/api/v1/ventas', {
      lines: [{ productId, quantity: 2 }],
      payment: { method: 'CASH', amount: '200' },
    });
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([201, 201]);
    expect(b.json<{ id: string }>().id).toBe(a.json<{ id: string }>().id);
    expect(await count('select count(*) as n from sale')).toBe(before + 1);
    expect(
      await count(
        "select count(*) as n from stock_movement where product_id = $1 and type = 'SALE_EXIT'",
        [productId],
      ),
    ).toBe(movesBefore + 1);
    // Una de las dos se marca como repetición.
    expect([a, b].filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(1);
  });

  it('Registrar compra: una compra y un solo ingreso', async () => {
    const before = await count('select count(*) as n from purchase');
    const { a, b } = await twice('/api/v1/compras', {
      branchId: SC1.id,
      items: [{ productId, quantity: '5', unitCost: '41' }],
    });
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([201, 201]);
    expect(b.json<{ id: string }>().id).toBe(a.json<{ id: string }>().id);
    expect(await count('select count(*) as n from purchase')).toBe(before + 1);
  });

  it('Crear producto: un producto', async () => {
    const name = `Producto doble ${randomUUID().slice(0, 8)}`;
    const { a, b } = await twice('/api/v1/productos', {
      name,
      locations: [{ branchId: SC1.id, location: 'D-9' }],
    });
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([201, 201]);
    expect(b.json<{ id: string }>().id).toBe(a.json<{ id: string }>().id);
    expect(await count('select count(*) as n from product where name = $1', [name])).toBe(1);
  });

  it('Solicitar, Enviar y Recibir una transferencia: una de cada una', async () => {
    const transfers = () => count('select count(*) as n from transfer');
    const before = await transfers();
    const { a, b } = await twice('/api/v1/transferencias', {
      originBranchId: SC1.id,
      destinationBranchId: SC2.id,
      items: [{ productId, quantity: '3' }],
    });
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([201, 201]);
    const id = a.json<{ id: string }>().id;
    expect(b.json<{ id: string }>().id).toBe(id);
    expect(await transfers()).toBe(before + 1);

    const out = () =>
      count(
        "select count(*) as n from stock_movement where product_id = $1 and type = 'TRANSFER_OUT'",
        [productId],
      );
    const outBefore = await out();
    const sent = await twice(`/api/v1/transferencias/${id}/enviar`, {});
    expect([sent.a.statusCode, sent.b.statusCode], `${sent.a.body} ${sent.b.body}`).toEqual([
      200, 200,
    ]);
    expect(await out()).toBe(outBefore + 1);

    const view = (await f.get(`/api/v1/transferencias/${id}`, admin)).json<{
      items: { id: string }[];
    }>();
    const inn = () =>
      count(
        "select count(*) as n from stock_movement where product_id = $1 and type = 'TRANSFER_IN'",
        [productId],
      );
    const inBefore = await inn();
    const received = await twice(
      `/api/v1/transferencias/${id}/recibir`,
      { items: [{ itemId: view.items[0]!.id, quantity: '3' }] },
      randomUUID(),
    );
    expect(
      [received.a.statusCode, received.b.statusCode],
      `${received.a.body} ${received.b.body}`,
    ).toEqual([200, 200]);
    expect(await inn()).toBe(inBefore + 1);
  });

  it('Aplicar lote: un solo trabajo de aplicación y un solo ingreso de stock', async () => {
    const upload = await f.app.inject({
      method: 'POST',
      url: `/api/v1/importaciones?archivo=lote.csv&branchId=${SC1.id}`,
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'text/csv' },
      payload: IMPORT_ROW('DBL-1'),
    });
    expect(upload.statusCode, upload.body).toBe(201);
    const batchId = upload.json<{ id: string }>().id;
    const { a, b } = await twice(`/api/v1/importaciones/${batchId}/aplicar`, {
      acceptBrands: [],
      acceptCategories: [],
    });
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([202, 202]);
    for (const deadline = Date.now() + 60_000; Date.now() < deadline;) {
      const job = await f.get(`/api/v1/importaciones/${batchId}/aplicacion`, admin);
      if (['SUCCEEDED', 'FAILED'].includes(job.json<{ status: string }>().status)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await count("select count(*) as n from product where sku = 'DBL-1'")).toBe(1);
    expect(
      await count(
        `select count(*) as n from stock_movement m join product p on p.id = m.product_id
         where p.sku = 'DBL-1' and m.type = 'INITIAL_STOCK'`,
      ),
    ).toBe(1);
  });

  it('Cierre de caja: un cierre', async () => {
    const before = await count('select count(*) as n from cash_close where branch_id = $1', [
      SC1.id,
    ]);
    const { a, b } = await twice('/api/v1/caja/cierres', {
      branchId: SC1.id,
      countedCash: '200',
      reason: 'Conteo del día',
    });
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([201, 201]);
    expect(b.json<{ id: string }>().id).toBe(a.json<{ id: string }>().id);
    expect(await count('select count(*) as n from cash_close where branch_id = $1', [SC1.id])).toBe(
      before + 1,
    );
  });

  it('la misma clave con otro cuerpo se rechaza, y una clave mal escrita también', async () => {
    const key = randomUUID();
    const body = {
      lines: [{ productId, quantity: 1 }],
      payment: { method: 'CASH', amount: '100' },
    };
    expect((await send(admin, '/api/v1/ventas', body, key)).statusCode).toBe(201);
    const other = await send(
      admin,
      '/api/v1/ventas',
      { ...body, lines: [{ productId, quantity: 2 }], payment: { method: 'CASH', amount: '200' } },
      key,
    );
    expect(other.statusCode).toBe(422);
    expect(f.errorShape(other).code).toBe('IDEMPOTENCY_KEY_REUSED');
    const invalid = await send(admin, '/api/v1/ventas', body, 'no-es-un-uuid');
    expect(invalid.statusCode).toBe(422);
    expect(f.errorShape(invalid).code).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('si la primera falla, la clave se libera y el reintento sí se ejecuta', async () => {
    const key = randomUUID();
    const bad = await send(
      admin,
      '/api/v1/ventas',
      { lines: [], payment: { method: 'CASH', amount: '1' } },
      key,
    );
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);
    const before = await count('select count(*) as n from sale');
    const good = await send(
      admin,
      '/api/v1/ventas',
      { lines: [], payment: { method: 'CASH', amount: '1' } },
      randomUUID(),
    );
    expect(good.statusCode).toBeGreaterThanOrEqual(400);
    expect(await count('select count(*) as n from sale')).toBe(before);
    expect(await count('select count(*) as n from idempotency_key where key = $1', [key])).toBe(0);
  });
});
