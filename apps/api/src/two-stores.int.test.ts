import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { totpNow } from './testing/mfa-client.js';
import { csvLine, utf8 } from './testing/xlsx-builder.js';
import { ImportBatchService, PRODUCT_COLUMNS } from './modules/catalog-import/index.js';
import { StockService } from './modules/inventory/index.js';
import { type PlatformSession, usePlatformFixture } from './testing/platform-fixture.js';

// ADR-039: dos tiendas en la misma instalación. La tienda B nunca ve ni modifica lo de la A, y cada
// una numera sus documentos desde 1.

const f = usePlatformFixture();

interface Shop {
  id: string;
  token: string;
  central: string;
  north: string;
  product: string;
  sku: string;
}
let boss: PlatformSession;
let a: Shop;
let b: Shop;
const ids: Record<string, string> = {};

const ok = async <T = { id: string }>(
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  token: string,
  payload?: Record<string, unknown>,
  headers?: Record<string, string>,
) => {
  const res = await f.request(method, url, token, payload, headers);
  expect([200, 201], `${method} ${url} ${res.statusCode} ${res.body}`).toContain(res.statusCode);
  return res.json<T>();
};

async function openShop(slug: string, productName: string): Promise<Shop> {
  const store = await f.createStore(boss.token, slug);
  const admin = await f.storeAdmin(store);
  const base = `/plataforma/tiendas/${store.id}/sucursales`;
  const north = await ok('POST', base, boss.token, { code: 'NOR', name: 'Norte' });
  const { items } = await ok<{ items: { id: string; isCentral: boolean }[] }>(
    'GET',
    base,
    boss.token,
  );
  const central = items.find((i) => i.isCentral)!.id;
  const { accessToken: token } = await ok<{ accessToken: string }>(
    'POST',
    '/auth/active-branch',
    admin.token,
    { branchCode: 'CEN' },
  );
  const sku = `SKU-${slug}`;
  const product = await ok('POST', '/productos', token, {
    name: productName,
    sku,
    locations: [
      { branchId: central, location: 'A-1' },
      { branchId: north.id, location: 'B-1' },
    ],
  });
  await ok('POST', '/compras', token, {
    branchId: central,
    items: [{ productId: product.id, quantity: '10', unitCost: '50' }],
  });
  await ok('POST', `/productos/${product.id}/precio`, token, { price: '200' });
  return { id: store.id, token, central, north: north.id, product: product.id, sku };
}

const sell = (shop: Shop, headers?: Record<string, string>) =>
  ok<{ id: string; number: number }>(
    'POST',
    '/ventas',
    shop.token,
    {
      lines: [{ productId: shop.product, quantity: 1 }],
      payment: { method: 'CASH', amount: '200.00' },
    },
    headers,
  );
const transferOf = (shop: Shop) =>
  ok<{ id: string; number: number }>('POST', '/transferencias', shop.token, {
    originBranchId: shop.central,
    destinationBranchId: shop.north,
    items: [{ productId: shop.product, quantity: '2' }],
  });
const quoteOf = (shop: Shop) =>
  ok<{ id: string; number: number }>('POST', '/cotizaciones', shop.token, {
    lines: [{ productId: shop.product, quantity: 1 }],
  });

// Todo lo que es de la tienda A, para comprobar que los intentos de B no cambiaron nada.
const TABLES = [
  'stock_movement',
  'stock_balance',
  'product',
  'product_cost',
  'sale',
  'sale_return',
  'quote',
  'transfer',
  'transfer_item',
  'purchase',
  'cash_close',
  'tax_rule',
  'margin_policy',
  'import_batch',
];
const snapshot = async () => {
  const out: Record<string, string> = {};
  for (const table of TABLES) {
    const [row] = await f.q<{ digest: string }>(
      `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest
         from ${table} t where organization_id = $1`,
      [a.id],
    );
    out[table] = row!.digest;
  }
  return out;
};

beforeAll(async () => {
  boss = await f.platform();
  a = await openShop('alfa', 'Amortiguador exclusivo de alfa');
  b = await openShop('beta', 'Bujía de beta');
  await f.request('POST', '/plataforma/auth/mfa/step-up', boss.token, {
    code: totpNow(boss.secret, 1),
  });
  const idem = { 'idempotency-key': randomUUID() };
  ids.idempotencyKey = idem['idempotency-key'];
  const sale = await sell(a, idem);
  ids.sale = sale.id;
  ids.saleNumber = String(sale.number);
  const transfer = await transferOf(a);
  ids.transfer = transfer.id;
  const quote = await quoteOf(a);
  ids.quote = quote.id;
  ids.purchase = (
    await f.q<{ id: string }>('select id from purchase where organization_id = $1', [a.id])
  )[0]!.id;
  await ok('POST', '/caja/cierres', a.token, { countedCash: '200' });
  await ok('PUT', '/configuracion/impuestos', a.token, {
    iva: '0.1',
    it: '0.02',
    reason: 'prueba',
  });
  await ok('PUT', '/configuracion/margen-global', a.token, { minMargin: '0.3' });
  const row: Partial<Record<(typeof PRODUCT_COLUMNS)[number]['key'], string>> = {
    internalCode: 'X-1',
    name: 'Filtro importado de alfa',
    location: 'A-2',
    quantity: '1',
    unitCost: '10',
    currency: 'BOB',
  };
  const upload = await f.app.inject({
    method: 'POST',
    url: `/api/v1/importaciones?archivo=lote.csv&branchId=${a.central}`,
    headers: { authorization: `Bearer ${a.token}`, 'content-type': 'text/csv' },
    payload: Buffer.from(
      utf8(
        [
          csvLine(PRODUCT_COLUMNS.map((c) => c.header)),
          csvLine(PRODUCT_COLUMNS.map((c) => row[c.key] ?? '')),
        ].join('\n'),
      ),
    ),
  });
  expect(upload.statusCode, upload.body).toBe(201);
  ids.batch = upload.json<{ id: string }>().id;
}, 120_000);

describe('aislamiento entre tiendas', () => {
  it('cada tienda numera desde 1 sus ventas, cotizaciones y transferencias', async () => {
    const mine = [await sell(b), await transferOf(b), await quoteOf(b)];
    expect(mine.map((d) => d.number)).toEqual([1, 1, 1]);
    expect(Number(ids.saleNumber)).toBe(1);
    expect((await sell(b)).number).toBe(2);
  });

  it('B no lee nada de A por id', async () => {
    for (const url of [
      `/ventas/${ids.sale}`,
      `/cotizaciones/${ids.quote}`,
      `/cotizaciones/${ids.quote}/imprimir`,
      `/transferencias/${ids.transfer}`,
      `/compras/${ids.purchase}`,
      `/importaciones/${ids.batch}`,
      `/importaciones/${ids.batch}/incidencias`,
      `/importaciones/${ids.batch}/aplicacion`,
      `/productos/${a.product}`,
      `/productos/${a.product}/precios`,
      `/productos/${a.product}/kardex?branchId=${b.central}`,
      `/productos/${a.product}/kardex?branchId=${a.central}`,
      `/productos/${b.product}/kardex?branchId=${a.central}`,
      `/catalog/products/${a.product}/equivalents`,
    ]) {
      const res = await f.request('GET', url, b.token);
      expect(res.statusCode, `${url} ${res.body}`).toBe(404);
    }
  });

  it('las listas, el reporte y la búsqueda de B no contienen nada de A', async () => {
    for (const url of [
      '/ventas?numero=1',
      '/cotizaciones',
      '/transferencias',
      '/importaciones',
      '/stock',
      `/stock?productId=${a.product}`,
      '/reportes/ventas-del-dia',
      '/catalog/search?q=amortiguador%20exclusivo',
      `/catalog/search?q=${a.sku}`,
      '/auditoria',
      '/users',
    ]) {
      const res = await f.request('GET', url, b.token);
      expect(res.statusCode, `${url} ${res.body}`).toBeLessThan(500);
      const secrets = [
        a.product,
        ids.sale!,
        ids.transfer!,
        ids.quote!,
        ids.batch!,
        'exclusivo de alfa',
      ];
      for (const secret of secrets) {
        expect(res.body.includes(secret), `${url} muestra ${secret}`).toBe(false);
      }
    }
    for (const url of [
      `/stock?branchId=${a.central}`,
      `/reportes/ventas-del-dia?branchId=${a.central}`,
    ]) {
      expect((await f.request('GET', url, b.token)).statusCode, url).toBe(404);
    }
  });

  it('B no modifica nada de A', async () => {
    const before = await snapshot();
    const attempts: [string, 'POST' | 'PUT' | 'PATCH', string, Record<string, unknown>][] = [
      ['anular', 'POST', `/ventas/${ids.sale}/anular`, { reason: 'ataque' }],
      [
        'devolver',
        'POST',
        `/ventas/${ids.sale}/devolver`,
        {
          items: [{ saleItemId: randomUUID(), quantity: 1 }],
          reason: 'ataque',
          branchId: b.central,
          refundMethod: 'CASH',
        },
      ],
      [
        'convertir',
        'POST',
        `/cotizaciones/${ids.quote}/convertir`,
        { payment: { method: 'CASH', amount: '200.00' } },
      ],
      ['enviar', 'POST', `/transferencias/${ids.transfer}/enviar`, {}],
      ['cancelar', 'POST', `/transferencias/${ids.transfer}/cancelar`, { reason: 'ataque' }],
      [
        'recibir',
        'POST',
        `/transferencias/${ids.transfer}/recibir`,
        { items: [{ itemId: randomUUID(), quantity: '2' }] },
      ],
      [
        'pedir desde A',
        'POST',
        '/transferencias',
        {
          originBranchId: a.central,
          destinationBranchId: b.north,
          items: [{ productId: a.product, quantity: '1' }],
        },
      ],
      [
        'pedir producto de A',
        'POST',
        '/transferencias',
        {
          originBranchId: b.central,
          destinationBranchId: b.north,
          items: [{ productId: a.product, quantity: '1' }],
        },
      ],
      [
        'ajustar en A',
        'POST',
        '/stock/ajustes',
        { productId: a.product, branchId: a.central, quantity: '-1', reason: 'ataque' },
      ],
      [
        'ajustar producto de A',
        'POST',
        '/stock/ajustes',
        {
          productId: a.product,
          branchId: b.central,
          quantity: '5',
          reason: 'ataque',
          location: 'Z-9',
          unitCost: '1',
        },
      ],
      [
        'comprar en A',
        'POST',
        '/compras',
        { branchId: a.central, items: [{ productId: a.product, quantity: '1', unitCost: '1' }] },
      ],
      [
        'comprar producto de A',
        'POST',
        '/compras',
        { branchId: b.central, items: [{ productId: a.product, quantity: '1', unitCost: '1' }] },
      ],
      [
        'vender producto de A',
        'POST',
        '/ventas',
        {
          lines: [{ productId: a.product, quantity: 1 }],
          payment: { method: 'CASH', amount: '200.00' },
        },
      ],
      [
        'cotizar producto de A',
        'POST',
        '/cotizaciones',
        { lines: [{ productId: a.product, quantity: 1 }] },
      ],
      ['precio', 'POST', `/productos/${a.product}/precio`, { price: '1' }],
      ['editar', 'PATCH', `/productos/${a.product}`, { name: 'robado' }],
      ['cerrar caja de A', 'POST', '/caja/cierres', { countedCash: '0', branchId: a.central }],
      [
        'aplicar lote',
        'POST',
        `/importaciones/${ids.batch}/aplicar`,
        { acceptBrands: [], acceptCategories: [] },
      ],
      ['revertir lote', 'POST', `/importaciones/${ids.batch}/revertir`, { reason: 'ataque' }],
    ];
    for (const [label, method, url, payload] of attempts) {
      const res = await f.request(method, url, b.token, payload);
      expect(res.statusCode, `${label} ${res.statusCode} ${res.body}`).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, `${label} ${res.body}`).toBeLessThan(500);
    }
    expect(await snapshot()).toEqual(before);
  });

  // Las consultas internas por id también exigen la organización: segunda barrera si algún día se
  // llaman sin haber comprobado antes de quién es el id.
  it('stock e importador por id no devuelven nada con la organización de otro', async () => {
    const stock = f.app.get(StockService, { strict: false });
    expect(await stock.availableStock(a.id, a.product, a.central)).toBe('9');
    expect(await stock.availableStock(b.id, a.product, a.central)).toBe('0');
    const service: unknown = f.app.get(ImportBatchService, { strict: false });
    const imports = service as {
      rowsOf(db: unknown, organizationId: string, batchId: string): Promise<unknown[]>;
      failOrphans(organizationId: string, batchId: string): Promise<void>;
    };
    expect(await imports.rowsOf(f.db, a.id, ids.batch!)).toHaveLength(1);
    expect(await imports.rowsOf(f.db, b.id, ids.batch!)).toHaveLength(0);
    await f.q(
      `insert into import_apply_job (organization_id, batch_id, kind, status, total_rows,
         requested_by_user_id)
       select organization_id, id, 'APPLY', 'RUNNING', 1,
         (select id from app_user where organization_id = $2 limit 1)
         from import_batch where id = $1`,
      [ids.batch, a.id],
    );
    const status = async () => {
      const sql = 'select status from import_apply_job where batch_id = $1';
      const [job] = await f.q<{ status: string }>(sql, [ids.batch]);
      return job!.status;
    };
    await imports.failOrphans(b.id, ids.batch!);
    expect(await status()).toBe('RUNNING');
    await imports.failOrphans(a.id, ids.batch!);
    expect(await status()).toBe('FAILED');
  });

  it('la configuración de A no llega a B', async () => {
    const taxes = await ok<{ isDefault: boolean }>('GET', '/configuracion/impuestos', b.token);
    expect(taxes.isDefault).toBe(true);
    const margin = await ok<{ globalMinMargin: string }>('GET', '/configuracion/margen', b.token);
    expect(margin.globalMinMargin).toBe('0.2000');
  });

  it('la clave de idempotencia de A no devuelve su venta a B', async () => {
    const sale = await sell(b, { 'idempotency-key': ids.idempotencyKey! });
    expect(sale.id).not.toBe(ids.sale);
    const [row] = await f.q('select organization_id from sale where id = $1', [sale.id]);
    expect(row).toEqual({ organization_id: b.id });
  });
});
