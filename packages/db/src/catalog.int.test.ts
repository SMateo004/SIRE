import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDatabase, type TestDatabase } from './testing/postgres.js';

// Restricciones del esquema (ADR-027). La validación de atributos contra el catálogo es del servidor.
describe('esquema del catálogo', () => {
  let db: TestDatabase;
  let rw: pg.Client;
  let org: string;
  let sequence = 0;

  const newProduct = async (): Promise<string> => {
    const { rows } = await rw.query<{ id: string }>(
      'insert into product (organization_id, sku, name) values ($1, $2, $3) returning id',
      [org, `SKU-${++sequence}`, 'Filtro de aceite'],
    );
    return rows[0]!.id;
  };
  const addCode = (productId: string, type: string, code: string, organization = org) =>
    rw.query(
      'insert into product_code (organization_id, product_id, type, code) values ($1, $2, $3, $4)',
      [organization, productId, type, code],
    );
  const newVehicle = async (values: Partial<Record<string, string | number | null>> = {}) => {
    const v = {
      make: 'Toyota',
      model: 'Corolla',
      generation: `G${++sequence}`,
      year_from: 2009,
      year_to: 2013,
      engine: '1.8',
      ...values,
    };
    const { rows } = await rw.query<{ id: string }>(
      `insert into vehicle (organization_id, make, model, generation, year_from, year_to, engine)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [org, v.make, v.model, v.generation, v.year_from, v.year_to, v.engine],
    );
    return rows[0]!.id;
  };
  const orderedPair = async () => {
    const [x, y] = [await newProduct(), await newProduct()];
    return x < y ? [x, y] : [y, x];
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    await db.migrate();
    rw = await db.connect('app_rw');
  });

  beforeEach(async () => {
    const { rows } = await rw.query<{ id: string }>(
      'insert into organization (name) values ($1) returning id',
      [`Org ${++sequence}`],
    );
    org = rows[0]!.id;
  });

  afterAll(async () => {
    await rw?.end();
    await db?.container.stop();
  });

  it('normaliza códigos con separadores al mismo valor', async () => {
    const id = await newProduct();
    await addCode(id, 'OEM', '0 986-AF 0143');
    await addCode(id, 'SUPPLIER', '0986af.01/43');
    const { rows } = await rw.query<{ normalized_code: string }>(
      "select normalized_code from product_code where product_id = $1 and type <> 'INTERNAL'",
      [id],
    );
    expect(rows.map((r) => r.normalized_code)).toEqual(['0986AF0143', '0986AF0143']);
  });

  it('un código solo con separadores se rechaza', async () => {
    await expect(addCode(await newProduct(), 'OEM', ' - . / ')).rejects.toMatchObject({
      constraint: 'product_code_not_blank_check',
    });
  });

  it('un INTERNAL repetido se rechaza; un OEM repetido entre productos, no', async () => {
    const [a, b] = [await newProduct(), await newProduct()];
    await addCode(a, 'INTERNAL', 'INT-1');
    await expect(addCode(b, 'INTERNAL', 'int 1')).rejects.toMatchObject({
      constraint: 'product_code_org_unique_types_uq',
    });
    await addCode(a, 'OEM', 'OEM-1');
    await expect(addCode(b, 'OEM', 'OEM 1')).resolves.toBeDefined();
  });

  it('un EAN repetido se rechaza (CAT-02)', async () => {
    await addCode(await newProduct(), 'EAN', '2000000000015');
    await expect(addCode(await newProduct(), 'EAN', '2000000000015')).rejects.toMatchObject({
      constraint: 'product_code_org_unique_types_uq',
    });
  });

  it('un código no puede apuntar a un producto de otra organización', async () => {
    const id = await newProduct();
    const { rows } = await rw.query<{ id: string }>(
      "insert into organization (name) values ('Otra') returning id",
    );
    await expect(addCode(id, 'OEM', 'X-1', rows[0]!.id)).rejects.toMatchObject({
      constraint: 'product_code_product_fk',
    });
  });

  it('un producto nace activo y sin precio aprobado', async () => {
    const { rows } = await rw.query<{ status: string; price_status: string }>(
      'select status, price_status from product where id = $1',
      [await newProduct()],
    );
    expect(rows[0]).toEqual({ status: 'ACTIVE', price_status: 'PRICE_PENDING' });
  });

  it('un producto no se borra, ni como app_rw ni como dueño', async () => {
    const id = await newProduct();
    await expect(rw.query('delete from product where id = $1', [id])).rejects.toThrow(/permission/);
    const owner = await db.connect('app_owner');
    try {
      await expect(owner.query('delete from product where id = $1', [id])).rejects.toThrow(
        /solo inserción/,
      );
    } finally {
      await owner.end();
    }
  });

  it('un vehículo no se duplica por marca, modelo, generación y motor', async () => {
    await newVehicle({ generation: 'E140', engine: '1.8' });
    await expect(
      newVehicle({ make: 'TOYOTA', model: 'corolla', generation: 'e140', engine: '1.8' }),
    ).rejects.toMatchObject({ constraint: 'vehicle_org_natural_key_uq' });
  });

  it('dos vehículos sin generación ni motor chocan aunque difieran los años', async () => {
    await newVehicle({ generation: null, engine: null, year_from: 2003, year_to: 2008 });
    await expect(
      newVehicle({ generation: null, engine: null, year_from: 2009, year_to: 2013 }),
    ).rejects.toMatchObject({ constraint: 'vehicle_org_natural_key_uq' });
  });

  it('rechaza un rango de años invertido', async () => {
    await expect(newVehicle({ year_from: 2013, year_to: 2009 })).rejects.toMatchObject({
      constraint: 'vehicle_years_check',
    });
  });

  it('la compatibilidad filtra con año dentro y fuera del rango', async () => {
    const [product, vehicle] = [await newProduct(), await newVehicle()];
    await rw.query(
      'insert into product_compatibility (organization_id, product_id, vehicle_id) values ($1, $2, $3)',
      [org, product, vehicle],
    );
    const count = async (year: number) => {
      const { rows } = await rw.query<{ total: number }>(
        `select count(*)::int as total from product_compatibility pc join vehicle v on v.id = pc.vehicle_id
         where pc.product_id = $1 and $2::smallint between v.year_from and v.year_to`,
        [product, year],
      );
      return rows[0]!.total;
    };
    expect(await count(2010)).toBe(1);
    expect(await count(2014)).toBe(0);
  });

  describe('equivalencias', () => {
    const addEquivalence = (a: string, b: string) =>
      rw.query(
        "insert into product_equivalence (organization_id, product_a_id, product_b_id, type) values ($1, $2, $3, 'IDENTICAL')",
        [org, a, b],
      );
    const equivalentsOf = async (id: string) => {
      const { rows } = await rw.query<{ equivalent_id: string }>(
        'select equivalent_id from product_equivalence_view where product_id = $1',
        [id],
      );
      return rows.map((r) => r.equivalent_id);
    };

    it('B↔A no duplica A↔B y se lee en los dos sentidos', async () => {
      const [a, b] = (await orderedPair()) as [string, string];
      await addEquivalence(a, b);
      await expect(addEquivalence(b, a)).rejects.toMatchObject({
        constraint: 'product_equivalence_order_check',
      });
      await expect(addEquivalence(a, b)).rejects.toMatchObject({ code: '23505' });
      expect(await equivalentsOf(a)).toEqual([b]);
      expect(await equivalentsOf(b)).toEqual([a]);
    });

    it('A↔A se rechaza', async () => {
      const id = await newProduct();
      await expect(addEquivalence(id, id)).rejects.toMatchObject({
        constraint: 'product_equivalence_order_check',
      });
    });

    it('no infiere transitividad', async () => {
      const ids = [await newProduct(), await newProduct(), await newProduct()].sort();
      const [a, b, c] = ids as [string, string, string];
      await addEquivalence(a, b);
      await addEquivalence(b, c);
      expect(await equivalentsOf(a)).toEqual([b]);
    });
  });

  describe('atributos', () => {
    const newDefinition = async () => {
      const key = `medida_${++sequence}`;
      const { rows } = await rw.query<{ id: string }>(
        "insert into attribute_definition (organization_id, key, label, data_type) values ($1, $2, 'Medida', 'NUMBER') returning id",
        [org, key],
      );
      return { id: rows[0]!.id, key };
    };
    const changeType = (id: string) =>
      rw.query("update attribute_definition set data_type = 'TEXT' where id = $1", [id]);

    it('product.attributes debe ser un objeto JSON', async () => {
      await expect(
        rw.query('update product set attributes = $1::jsonb where id = $2', [
          '[1]',
          await newProduct(),
        ]),
      ).rejects.toMatchObject({ constraint: 'product_attributes_object_check' });
    });

    it('un tipo LIST exige opciones y los demás no las admiten', async () => {
      await expect(
        rw.query(
          "insert into attribute_definition (organization_id, key, label, data_type) values ($1, 'lista', 'L', 'LIST')",
          [org],
        ),
      ).rejects.toMatchObject({ constraint: 'attribute_definition_options_check' });
    });

    it('cambiar el tipo se permite sin valores y se rechaza con valores', async () => {
      const unused = await newDefinition();
      await expect(changeType(unused.id)).resolves.toBeDefined();

      const used = await newDefinition();
      await rw.query('update product set attributes = $1::jsonb where id = $2', [
        JSON.stringify({ [used.key]: 10 }),
        await newProduct(),
      ]);
      await expect(changeType(used.id)).rejects.toThrow(/ya tiene valores/);
    });
  });

  describe('SKU generado', () => {
    const SKU_FORMAT = /^SIS-\d{7,}$/;
    const insertProduct = async (client: pg.Client, sql: string, ...params: unknown[]) => {
      const { rows } = await client.query<{ id: string; sku: string }>(`${sql} returning id, sku`, [
        org,
        ...params,
      ]);
      return rows[0]!;
    };
    const omitted = () =>
      insertProduct(rw, "insert into product (organization_id, name) values ($1, 'Sin SKU')");
    const internalCodes = async (productId: string) => {
      const { rows } = await rw.query<{ code: string; normalized_code: string }>(
        "select code, normalized_code from product_code where product_id = $1 and type = 'INTERNAL'",
        [productId],
      );
      return rows;
    };

    it('sin SKU, la base lo genera y lo registra como código INTERNAL buscable', async () => {
      const product = await omitted();
      expect(product.sku).toMatch(SKU_FORMAT);
      expect(await internalCodes(product.id)).toEqual([
        { code: product.sku, normalized_code: product.sku.replace('-', '') },
      ]);
    });

    it.each([
      ['NULL', null],
      ['vacío', ''],
      ['solo espacios', '   '],
    ])('con SKU %s también lo genera', async (_label, sku) => {
      const product = await insertProduct(
        rw,
        "insert into product (organization_id, sku, name) values ($1, $2, 'P')",
        sku,
      );
      expect(product.sku).toMatch(SKU_FORMAT);
    });

    it('un SKU informado se conserva y también queda como INTERNAL', async () => {
      const product = await insertProduct(
        rw,
        "insert into product (organization_id, sku, name) values ($1, 'ABC-1', 'P')",
      );
      expect(product.sku).toBe('ABC-1');
      expect(await internalCodes(product.id)).toEqual([{ code: 'ABC-1', normalized_code: 'ABC1' }]);
    });

    it('un SKU informado que solo difiere en separadores se rechaza', async () => {
      await insertProduct(
        rw,
        "insert into product (organization_id, sku, name) values ($1, 'ABC-1', 'P')",
      );
      await expect(
        insertProduct(
          rw,
          "insert into product (organization_id, sku, name) values ($1, 'abc 1', 'P')",
        ),
      ).rejects.toMatchObject({ constraint: 'product_code_org_unique_types_uq' });
    });

    it('salta un valor que ya se cargó a mano con el mismo formato', async () => {
      const previous = Number((await omitted()).sku.slice(4));
      const taken = `SIS-${String(previous + 1).padStart(7, '0')}`;
      await insertProduct(
        rw,
        "insert into product (organization_id, sku, name) values ($1, $2, 'A mano')",
        taken,
      );
      expect(Number((await omitted()).sku.slice(4))).toBe(previous + 2);
    });

    it('inserciones concurrentes no repiten SKU', async () => {
      const clients = await Promise.all(Array.from({ length: 5 }, () => db.connect('app_rw')));
      try {
        const created = await Promise.all(
          clients.map(async (client) => {
            const skus: string[] = [];
            for (let i = 0; i < 10; i++) {
              const { sku } = await insertProduct(
                client,
                "insert into product (organization_id, name) values ($1, 'Concurrente')",
              );
              skus.push(sku);
            }
            return skus;
          }),
        );
        expect(new Set(created.flat()).size).toBe(50);
      } finally {
        await Promise.all(clients.map((client) => client.end()));
      }
    });
  });
});
