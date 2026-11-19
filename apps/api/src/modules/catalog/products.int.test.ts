// Alta y edición de productos contra la API real y PostgreSQL (ADR-027 §1, §2, §6 y §7).
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface ProductView {
  id: string;
  sku: string;
  name: string;
  brandId: string | null;
  categoryId: string | null;
  unitId: string | null;
  status: string;
  priceStatus: string;
  attributes: Record<string, unknown>;
  codes: { type: string; code: string }[];
}

interface ErrorBody {
  error: { code: string; issues?: { path: string; message: string }[] };
}

describe('alta y edición de productos', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  const ids = { brand: '', filters: '', brakes: '', unit: '', foreignBrand: '' };

  it('prepara ADMIN, vendedor, marca, categorías, unidad y atributos', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    const one = async (sql: string, values: unknown[]) =>
      (await f.q<{ id: string }>(`${sql} returning id`, values))[0]!.id;
    ids.brand = await one("insert into brand (organization_id, name) values ($1, 'Bosch')", [ORG]);
    ids.filters = await one("insert into category (organization_id, name) values ($1, 'Filtros')", [
      ORG,
    ]);
    ids.brakes = await one("insert into category (organization_id, name) values ($1, 'Frenos')", [
      ORG,
    ]);
    ids.unit = await one(
      "insert into unit (organization_id, code, name) values ($1, 'PZA', 'Pieza')",
      [ORG],
    );
    ids.foreignBrand = await one("insert into brand (organization_id, name) values ($1, 'Ajena')", [
      f.otherOrgId,
    ]);
    const diameter = await one(
      `insert into attribute_definition (organization_id, key, label, data_type, required)
       values ($1, 'diametro_mm', 'Diámetro', 'NUMBER', true)`,
      [ORG],
    );
    await f.q(
      `insert into attribute_definition_category (organization_id, attribute_definition_id, category_id)
       values ($1, $2, $3)`,
      [ORG, diameter, ids.filters],
    );
    await f.q(
      `insert into attribute_definition (organization_id, key, label, data_type, options)
       values ($1, 'rosca', 'Rosca', 'LIST', '["M20","M22"]')`,
      [ORG],
    );
  });

  it('sin producto.crear: 403; el vendedor tampoco edita, pero ve el producto', async () => {
    expect((await f.request('POST', '/api/v1/productos', seller, { name: 'X' })).statusCode).toBe(
      403,
    );
    const created = await f.request('POST', '/api/v1/productos', admin, { name: 'Bujía' });
    const { id } = created.json<ProductView>();
    expect(
      (await f.request('PATCH', `/api/v1/productos/${id}`, seller, { name: 'Otra' })).statusCode,
    ).toBe(403);
    expect((await f.request('GET', `/api/v1/productos/${id}`, seller)).statusCode).toBe(200);
  });

  it('alta sin SKU: lo genera la base, queda buscable y nace con precio pendiente', async () => {
    const res = await f.request('POST', '/api/v1/productos', admin, {
      name: '  Filtro de aceite  ',
      brandId: ids.brand,
      categoryId: ids.filters,
      unitId: ids.unit,
      codes: [
        { type: 'OEM', code: '0 986-AF 0143' },
        { type: 'EAN', code: '4047024123456' },
      ],
      attributes: { diametro_mm: 76, rosca: 'M20' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<ProductView>();
    expect(body).toMatchObject({
      name: 'Filtro de aceite',
      brandId: ids.brand,
      categoryId: ids.filters,
      unitId: ids.unit,
      status: 'ACTIVE',
      priceStatus: 'PRICE_PENDING',
      attributes: { diametro_mm: 76, rosca: 'M20' },
    });
    expect(body.sku).toMatch(/^SIS-\d{7}$/);
    expect(body.codes).toEqual(
      [
        { type: 'INTERNAL', code: body.sku },
        { type: 'OEM', code: '0 986-AF 0143' },
        { type: 'EAN', code: '4047024123456' },
      ].sort((a, b) => a.type.localeCompare(b.type)),
    );
    const audit = await f.q<{ action: string; after: Record<string, unknown> }>(
      'select action, after from audit_event where entity_id = $1',
      [body.id],
    );
    expect(audit.map((a) => a.action)).toEqual(['product.created']);
    expect(audit[0]!.after).toMatchObject({ sku: body.sku, name: 'Filtro de aceite' });
  });

  it('alta con SKU informado lo conserva; repetido o con un EAN ajeno: 409', async () => {
    const res = await f.request('POST', '/api/v1/productos', admin, { sku: 'BOS-001', name: 'A' });
    expect(res.statusCode).toBe(201);
    expect(res.json<ProductView>().sku).toBe('BOS-001');
    const again = await f.request('POST', '/api/v1/productos', admin, {
      sku: 'bos 001',
      name: 'B',
    });
    // El SKU difiere en texto pero normaliza igual: lo rechaza el código INTERNAL único.
    expect(again.statusCode).toBe(409);
    expect(again.json<ErrorBody>().error.code).toBe('PRODUCT_CODE_TAKEN');
    const ean = await f.request('POST', '/api/v1/productos', admin, {
      name: 'C',
      codes: [{ type: 'EAN', code: '4047024123456' }],
    });
    expect(ean.statusCode).toBe(409);
    // Un OEM repetido entre productos sí vale (ADR-027 §2).
    const oem = await f.request('POST', '/api/v1/productos', admin, {
      name: 'D',
      codes: [{ type: 'OEM', code: '0986AF0143' }],
    });
    expect(oem.statusCode).toBe(201);
  });

  it('validación: 422 con el campo que falla', async () => {
    const issues = async (payload: Record<string, unknown>) => {
      const res = await f.request('POST', '/api/v1/productos', admin, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(422);
      return res.json<ErrorBody>().error.issues?.map((i) => i.path) ?? [];
    };
    await issues({});
    await issues({ name: '   ' });
    await issues({ name: 'X', price: '10' });
    await issues({ name: 'X', codes: [{ type: 'INTERNAL', code: 'Z' }] });
    expect(await issues({ name: 'X', brandId: ids.foreignBrand })).toEqual(['brandId']);
    expect(await issues({ name: 'X', categoryId: ids.filters })).toEqual([
      'attributes.diametro_mm',
    ]);
    expect(await issues({ name: 'X', attributes: { rosca: 'M99' } })).toEqual(['attributes.rosca']);
    expect(await issues({ name: 'X', attributes: { color: 'rojo' } })).toEqual([
      'attributes.color',
    ]);
    expect(
      await issues({
        name: 'X',
        codes: [
          { type: 'OEM', code: 'AB-1' },
          { type: 'OEM', code: 'ab1' },
        ],
      }),
    ).toEqual(['codes']);
  });

  it('edición: cambia campos, reemplaza códigos, combina atributos y audita solo lo cambiado', async () => {
    const created = (
      await f.request('POST', '/api/v1/productos', admin, {
        sku: 'EDIT-1',
        name: 'Pastilla',
        codes: [{ type: 'OEM', code: 'OLD-1' }],
        attributes: { rosca: 'M20' },
      })
    ).json<ProductView>();
    const res = await f.request('PATCH', `/api/v1/productos/${created.id}`, admin, {
      name: 'Pastilla de freno',
      categoryId: ids.brakes,
      codes: [{ type: 'SUPPLIER', code: 'PROV-9' }],
      attributes: { rosca: 'M22' },
      reason: 'Ficha corregida',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<ProductView>()).toMatchObject({
      sku: 'EDIT-1',
      name: 'Pastilla de freno',
      categoryId: ids.brakes,
      attributes: { rosca: 'M22' },
      codes: [
        { type: 'INTERNAL', code: 'EDIT-1' },
        { type: 'SUPPLIER', code: 'PROV-9' },
      ],
    });
    const [audit] = await f.q<{ before: unknown; after: unknown; reason: string }>(
      "select before, after, reason from audit_event where entity_id = $1 and action = 'product.updated'",
      [created.id],
    );
    expect(audit).toEqual({
      before: {
        name: 'Pastilla',
        categoryId: null,
        attributes: { rosca: 'M20' },
        codes: ['INTERNAL:EDIT-1', 'OEM:OLD-1'],
      },
      after: {
        name: 'Pastilla de freno',
        categoryId: ids.brakes,
        attributes: { rosca: 'M22' },
        codes: ['INTERNAL:EDIT-1', 'SUPPLIER:PROV-9'],
      },
      reason: 'Ficha corregida',
    });

    // null quita el atributo; se descontinúa, no se borra.
    const removed = await f.request('PATCH', `/api/v1/productos/${created.id}`, admin, {
      attributes: { rosca: null },
      status: 'DISCONTINUED',
    });
    expect(removed.json<ProductView>()).toMatchObject({ attributes: {}, status: 'DISCONTINUED' });
  });

  it('edición: cambiar a una categoría con obligatorio exige el atributo; el SKU no se edita', async () => {
    const { id } = (
      await f.request('POST', '/api/v1/productos', admin, { name: 'Sin categoría' })
    ).json<ProductView>();
    const url = `/api/v1/productos/${id}`;
    const missing = await f.request('PATCH', url, admin, { categoryId: ids.filters });
    expect(missing.statusCode).toBe(422);
    expect(missing.json<ErrorBody>().error.issues?.map((i) => i.path)).toEqual([
      'attributes.diametro_mm',
    ]);
    const ok = await f.request('PATCH', url, admin, {
      categoryId: ids.filters,
      attributes: { diametro_mm: 80 },
    });
    expect(ok.statusCode).toBe(200);
    expect((await f.request('PATCH', url, admin, { sku: 'NUEVO' })).statusCode).toBe(422);
    expect((await f.request('PATCH', url, admin, {})).statusCode).toBe(422);
    expect((await f.request('PATCH', url, admin, { reason: 'solo motivo' })).statusCode).toBe(422);
  });

  it('una edición que no cambia nada no deja auditoría', async () => {
    const { id } = (
      await f.request('POST', '/api/v1/productos', admin, { name: 'Igual' })
    ).json<ProductView>();
    expect(
      (await f.request('PATCH', `/api/v1/productos/${id}`, admin, { name: 'Igual' })).statusCode,
    ).toBe(200);
    const rows = await f.q(
      "select 1 from audit_event where entity_id = $1 and action = 'product.updated'",
      [id],
    );
    expect(rows).toEqual([]);
  });

  it('producto de otra organización: 404 al ver y al editar', async () => {
    const [other] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'AJENO-P', 'Ajeno') returning id",
      [f.otherOrgId],
    );
    const url = `/api/v1/productos/${other!.id}`;
    expect((await f.request('GET', url, admin)).statusCode).toBe(404);
    expect((await f.request('PATCH', url, admin, { name: 'Mío' })).statusCode).toBe(404);
  });
});
