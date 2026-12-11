// Atributos de producto definidos por el admin (OLEADA 3) contra la API real y PostgreSQL: alta,
// cambio, baja, y las reglas que impiden quitar de debajo de los productos lo que ya usan.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;

interface Attribute {
  id: string;
  key: string;
  label: string;
  dataType: string;
  options: string[] | null;
  required: boolean;
  categoryIds: string[];
  productCount: number;
}

describe('atributos de producto desde la interfaz', () => {
  const f = useIdorFixture();
  let admin: string;
  const url = (path = '') => `/api/v1/atributos${path}`;
  const code = (res: { json: <T>() => T }) => res.json<{ error: { code: string } }>().error.code;
  const create = (body: Record<string, unknown>, token = admin) =>
    f.request('POST', url(), token, body);
  const list = async () => (await f.get(url(), admin)).json<Attribute[]>();
  const byKey = async (key: string) => (await list()).find((a) => a.key === key)!;
  const category = async (name: string) =>
    (
      await f.q<{ id: string }>(
        'insert into category (organization_id, name) values ($1, $2) returning id',
        [ORG, name],
      )
    )[0]!.id;
  const product = async (name: string, categoryId: string | null, attributes: object) =>
    f.q(
      'insert into product (organization_id, sku, name, category_id, attributes) values ($1, $2, $3, $4, $5::jsonb)',
      [ORG, `AT-${name}`, name, categoryId, JSON.stringify(attributes)],
    );

  it('prepara un administrador', async () => {
    admin = await f.adminToken();
  });

  it('solo con atributo.gestionar: un vendedor recibe 403', async () => {
    const seller = (await f.login((await f.createSeller()).username)).token;
    expect((await f.get(url(), seller)).statusCode).toBe(403);
    expect(
      (await create({ key: 'colado', label: 'Colado', dataType: 'TEXT' }, seller)).statusCode,
    ).toBe(403);
    expect((await f.q("select 1 from attribute_definition where key = 'colado'")).length).toBe(0);
  });

  it('crea un atributo de cada tipo y lo valida un producto', async () => {
    const list1 = await create({
      key: 'material',
      label: 'Material',
      dataType: 'LIST',
      options: ['Acero', 'Aluminio'],
      required: false,
      filterable: true,
    });
    expect(list1.statusCode).toBe(201);
    expect(list1.json<Attribute>()).toMatchObject({
      key: 'material',
      options: ['Acero', 'Aluminio'],
      productCount: 0,
    });
    for (const [key, dataType] of [
      ['largo', 'NUMBER'],
      ['usado', 'BOOLEAN'],
      ['nota', 'TEXT'],
    ] as const) {
      expect((await create({ key, label: key, dataType })).statusCode).toBe(201);
    }
    const events = await f.q<{ action: string; after: Record<string, unknown> }>(
      "select action, after from audit_event where entity_type = 'attribute_definition' and action = 'attribute.created' order by occurred_at",
    );
    expect(events).toHaveLength(4);
    expect(events[0]!.after).toMatchObject({ key: 'material', dataType: 'LIST' });
  });

  it('rechaza lo mal formado y lo repetido', async () => {
    const bad = async (body: Record<string, unknown>) => {
      const res = await create(body);
      return [res.statusCode, res.statusCode === 201 ? '' : code(res)] as const;
    };
    expect((await bad({ key: 'Mayus', label: 'x', dataType: 'TEXT' }))[0]).toBe(422);
    expect(await bad({ key: 'otra', label: 'x', dataType: 'TEXT', options: ['a'] })).toEqual([
      422,
      'OPTIONS_NOT_ALLOWED',
    ]);
    expect(await bad({ key: 'otra', label: 'x', dataType: 'LIST' })).toEqual([
      422,
      'OPTIONS_REQUIRED',
    ]);
    expect((await bad({ key: 'otra', label: 'x', dataType: 'LIST', options: ['A', 'a'] }))[0]).toBe(
      422,
    );
    expect(await bad({ key: 'material', label: 'x', dataType: 'TEXT' })).toEqual([
      409,
      'ATTRIBUTE_EXISTS',
    ]);
    expect(
      await bad({ key: 'otra', label: 'x', dataType: 'TEXT', categoryIds: [crypto.randomUUID()] }),
    ).toEqual([422, 'CATEGORY_NOT_FOUND']);
    expect((await bad({ key: 'otra', label: 'x', dataType: 'TEXT', extra: 1 }))[0]).toBe(422);
  });

  it('cambiar pide motivo, no cambia clave ni tipo y queda en la auditoría', async () => {
    const attr = await byKey('material');
    const put = (body: Record<string, unknown>) =>
      f.request('PUT', url(`/${attr.id}`), admin, body);
    expect(
      (await put({ label: 'Material', options: ['Acero', 'Aluminio', 'Cobre'] })).statusCode,
    ).toBe(422);
    expect((await put({ label: 'Material', reason: 'ok' })).statusCode).toBe(422);
    expect(
      (await put({ key: 'otro', label: 'Material', options: ['Acero'], reason: 'cambio' }))
        .statusCode,
    ).toBe(422);
    expect(
      (await put({ dataType: 'TEXT', label: 'Material', options: null, reason: 'cambio' }))
        .statusCode,
    ).toBe(422);
    const ok = await put({
      label: 'Material del repuesto',
      options: ['Acero', 'Aluminio', 'Cobre'],
      required: true,
      reason: 'Se suma el cobre',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<Attribute>()).toMatchObject({
      label: 'Material del repuesto',
      required: true,
      options: ['Acero', 'Aluminio', 'Cobre'],
    });
    const [event] = await f.q<{
      reason: string;
      before: { label: string };
      after: { label: string };
    }>(
      "select reason, before, after from audit_event where action = 'attribute.updated' order by occurred_at desc limit 1",
    );
    expect(event).toMatchObject({
      reason: 'Se suma el cobre',
      before: { label: 'Material' },
      after: { label: 'Material del repuesto' },
    });
    expect((await put({ label: 'x', options: ['A'], reason: 'sin acceso' })).statusCode).toBe(200);
    expect(
      (
        await f.request('PUT', url(`/${crypto.randomUUID()}`), admin, {
          label: 'x',
          options: null,
          reason: 'nadie',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('no se quita de la lista un valor que un producto usa', async () => {
    const attr = await byKey('material');
    await f.request('PUT', url(`/${attr.id}`), admin, {
      label: 'Material',
      options: ['Acero', 'Aluminio'],
      reason: 'restaurar',
    });
    await product('con-acero', null, { material: 'Acero' });
    const res = await f.request('PUT', url(`/${attr.id}`), admin, {
      label: 'Material',
      options: ['Aluminio'],
      reason: 'quitar acero',
    });
    expect([res.statusCode, code(res)]).toEqual([409, 'OPTION_IN_USE']);
    expect((await byKey('material')).options).toEqual(['Acero', 'Aluminio']);
    // Un valor que nadie usa sí se puede quitar.
    const ok = await f.request('PUT', url(`/${attr.id}`), admin, {
      label: 'Material',
      options: ['Acero'],
      reason: 'quitar aluminio',
    });
    expect(ok.statusCode).toBe(200);
    expect((await byKey('material')).productCount).toBe(1);
  });

  it('no se limita a ciertas categorías si hay productos de otras que ya lo tienen', async () => {
    const frenos = await category('Frenos de prueba');
    const motor = await category('Motor de prueba');
    const attr = await byKey('largo');
    await product('largo-frenos', frenos, { largo: 12 });
    const bad = await f.request('PUT', url(`/${attr.id}`), admin, {
      label: 'largo',
      categoryIds: [motor],
      reason: 'solo motor',
    });
    expect([bad.statusCode, code(bad)]).toEqual([409, 'CATEGORY_IN_USE']);
    const ok = await f.request('PUT', url(`/${attr.id}`), admin, {
      label: 'largo',
      categoryIds: [frenos, motor],
      reason: 'frenos y motor',
    });
    expect(ok.statusCode).toBe(200);
    expect((await byKey('largo')).categoryIds.sort()).toEqual([frenos, motor].sort());
  });

  it('quitar: solo un atributo que ningún producto usa, con motivo, y queda en la auditoría', async () => {
    const used = await byKey('material');
    const del = (id: string, body: Record<string, unknown> = { reason: 'ya no se usa' }) =>
      f.request('DELETE', url(`/${id}`), admin, body);
    const blocked = await del(used.id);
    expect([blocked.statusCode, code(blocked)]).toEqual([409, 'ATTRIBUTE_IN_USE']);
    const free = await byKey('nota');
    expect((await del(free.id, {})).statusCode).toBe(422);
    expect((await del(free.id)).statusCode).toBe(204);
    expect((await list()).some((a) => a.key === 'nota')).toBe(false);
    const [event] = await f.q<{ reason: string; before: { key: string } }>(
      "select reason, before from audit_event where action = 'attribute.deleted' limit 1",
    );
    expect(event).toMatchObject({ reason: 'ya no se usa', before: { key: 'nota' } });
    expect((await del(free.id)).statusCode).toBe(404);
  });

  it('no toca los atributos de otra organización', async () => {
    const [other] = await f.q<{ id: string }>(
      "insert into attribute_definition (organization_id, key, label, data_type) values ($1, 'ajeno', 'Ajeno', 'TEXT') returning id",
      [f.otherOrgId],
    );
    expect((await list()).some((a) => a.key === 'ajeno')).toBe(false);
    expect(
      (
        await f.request('PUT', url(`/${other!.id}`), admin, {
          label: 'x',
          options: null,
          reason: 'intruso',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await f.request('DELETE', url(`/${other!.id}`), admin, { reason: 'intruso' })).statusCode,
    ).toBe(404);
    expect(
      (await f.q('select 1 from attribute_definition where id = $1', [other!.id])).length,
    ).toBe(1);
  });
});
