import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../infra/crypto/index.js';
import {
  DEMO_EQUIVALENCES,
  DEMO_FITMENTS,
  DEMO_MARGINS,
  DEMO_PRODUCTS,
  DEMO_SEED,
  DEMO_TAXES,
  demoPrice,
  seedDemo,
} from './seed-demo-core.js';
import { SeedRefusedError } from './seed-dev.js';

// seed:demo contra PostgreSQL real, como app_rw: idempotente y con saldo = suma de movimientos.

// La contraseña temporal se genera en cada corrida: ninguna queda escrita en el repo.
const options = () => ({
  nodeEnv: 'test',
  allow: true,
  password: `demo-${randomBytes(12).toString('base64url')}`,
});

describe('seed de demostración', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  const hasher = new PasswordHasher();
  const org = DEMO_SEED.organization.id;

  const count = async (table: string): Promise<number> => {
    const { rows } = await conn.pool.query<{ n: string }>(
      `select count(*) as n from ${table} where organization_id = $1`,
      [org],
    );
    return Number(rows[0]!.n);
  };
  const snapshot = async () => ({
    branches: await count('branch'),
    users: await count('app_user'),
    products: await count('product'),
    codes: await count('product_code'),
    movements: await count('stock_movement'),
    balances: await count('stock_balance'),
    prices: await count('price_history'),
    margins: await count('margin_policy'),
    taxes: await count('tax_rule'),
    equivalences: await count('product_equivalence'),
    vehicles: await count('vehicle'),
    fitments: await count('product_compatibility'),
    audit: await count('audit_event'),
  });

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
  });

  afterAll(async () => {
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  it('carga la sucursal central, los dos usuarios con contraseña temporal y los 40 productos', async () => {
    const result = await seedDemo(conn.db, options(), hasher);
    expect(result.createdUsers).toEqual(['admin', 'vendedor']);
    expect(result.createdProducts).toBe(DEMO_PRODUCTS.length);
    expect(DEMO_PRODUCTS).toHaveLength(40);
    expect(result.pricedProducts).toBe(40);
    expect(result.createdEquivalences).toBe(DEMO_EQUIVALENCES.length);
    expect(result.createdFitments).toBe(DEMO_FITMENTS.flatMap(([, list]) => list).length);
    // Cada producto tiene al menos un vehículo, y el Corolla tiene dos rangos de años.
    expect(DEMO_FITMENTS).toHaveLength(40);
    const { rows: corollas } = await conn.pool.query(
      "select generation from vehicle where organization_id = $1 and model = 'Corolla' order by 1",
      [org],
    );
    expect(corollas).toEqual([{ generation: '2008-2013' }, { generation: '2014-2019' }]);

    const { rows: branches } = await conn.pool.query(
      'select is_central from branch where organization_id = $1 order by code',
      [org],
    );
    // Casa central y Sucursal Norte (la segunda, para el paso de transferencias del guion).
    expect(branches).toEqual([{ is_central: true }, { is_central: false }]);
    const { rows: users } = await conn.pool.query(
      'select username, status from app_user where organization_id = $1 order by username',
      [org],
    );
    expect(users).toEqual([
      { username: 'admin', status: 'PENDING_PASSWORD_CHANGE' },
      { username: 'vendedor', status: 'PENDING_PASSWORD_CHANGE' },
    ]);

    // Cada producto: vendible, con código interno, OEM y de proveedor, y su ubicación en la central.
    const { rows: products } = await conn.pool.query<{
      sku: string;
      price_status: string;
      types: string[];
      locations: string;
    }>(
      `select p.sku, p.price_status,
              array(select distinct type::text from product_code c where c.product_id = p.id order by 1) as types,
              (select count(*) from product_branch pb where pb.product_id = p.id) as locations
       from product p where p.organization_id = $1 order by p.sku`,
      [org],
    );
    expect(products).toHaveLength(40);
    for (const p of products) {
      expect(p.price_status, p.sku).toBe('SELLABLE');
      expect(p.types, p.sku).toEqual(['INTERNAL', 'OEM', 'SUPPLIER']);
      expect(Number(p.locations), p.sku).toBe(1);
    }
  });

  it('el saldo de cada producto, sucursal y ubicación es la suma de sus movimientos', async () => {
    const { rows } = await conn.pool.query<{ diffs: string; stocked: string }>(
      `with sums as (
         select product_id, branch_id, location_id, sum(quantity) as total
         from stock_movement where organization_id = $1
         group by product_id, branch_id, location_id)
       select
         (select count(*) from sums s full join stock_balance b
            on b.product_id = s.product_id and b.branch_id = s.branch_id
           and b.location_id = s.location_id
          where coalesce(s.total, 0) <> coalesce(b.quantity, 0)
            and coalesce(b.organization_id, $1) = $1) as diffs,
         (select count(*) from stock_balance where organization_id = $1 and quantity > 0) as stocked`,
      [org],
    );
    expect(Number(rows[0]!.diffs)).toBe(0);
    // Los cuatro sin stock existen para mostrar sus equivalentes.
    expect(Number(rows[0]!.stocked)).toBe(DEMO_PRODUCTS.filter((p) => p[7] > 0).length);
    expect(DEMO_PRODUCTS.filter((p) => p[7] === 0)).toHaveLength(4);
  });

  it('cada precio deja al menos el margen mínimo que le toca, con IVA más IT', async () => {
    const { rows } = await conn.pool.query<{ sku: string; category: string; price: string }>(
      `select p.sku, c.name as category, h.price
       from product p join category c on c.id = p.category_id
       join price_history h on h.product_id = p.id
       where p.organization_id = $1`,
      [org],
    );
    const categoryMargins: Record<string, string> = DEMO_MARGINS.categories;
    const charges = Number(DEMO_TAXES.iva) + Number(DEMO_TAXES.it);
    for (const row of rows) {
      const cost = Number(DEMO_PRODUCTS.find((p) => p[0] === row.sku)![6]);
      const min = Number(categoryMargins[row.category] ?? DEMO_MARGINS.global);
      const price = Number(row.price);
      expect((price * (1 - charges) - cost) / price, row.sku).toBeGreaterThanOrEqual(min);
    }
    // Con costo 100 y margen 20 %, la lectura A de D-04 da 156,25 (CLAUDE.md §3); con 8 puntos más, 179.
    expect(demoPrice('100.00', '0.2000')).toBe('179.00');
  });

  it('una segunda corrida no crea ni cambia nada', async () => {
    const before = await snapshot();
    const again = await seedDemo(conn.db, options(), hasher);
    expect(again).toEqual({
      createdUsers: [],
      createdProducts: 0,
      pricedProducts: 0,
      createdEquivalences: 0,
      createdFitments: 0,
    });
    expect(await snapshot()).toEqual(before);
  });

  it('se niega si la base tiene otra organización, y no toca nada', async () => {
    const before = await snapshot();
    await conn.pool.query(
      "insert into organization (id, name, slug) values ($1, 'Otra tienda', 'otra')",
      ['019a2b00-0000-7000-8000-00000000ffff'],
    );
    await expect(seedDemo(conn.db, options(), hasher)).rejects.toThrow(SeedRefusedError);
    expect(await snapshot()).toEqual(before);
  });
});
