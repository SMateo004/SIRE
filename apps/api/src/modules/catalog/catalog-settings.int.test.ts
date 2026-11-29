// Categorías, marcas, margen mínimo por categoría y global, y el interruptor de la alerta de margen
// (ADR-017, ADR-027), contra la API real y PostgreSQL. Ventas lee las mismas filas: margin_policy y
// el ajuste sales.below_margin_requires_authorization.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const SWITCH = 'sales.below_margin_requires_authorization';

interface CategoryView {
  id: string;
  name: string;
  parentId: string | null;
  minMargin?: string | null;
}
interface MarginSettings {
  globalMinMargin?: string | null;
  belowMarginRequiresAuthorization: boolean;
}
interface ErrorBody {
  error: { code: string };
}

describe('categorías, marcas y margen mínimo', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  // categoria.gestionar, marca.gestionar, producto.ver y configuracion.gestionar, sin precio.editar
  // ni margen.ver.
  let manager: string;

  const auditOf = (action: string, entityId: string) =>
    f.q<{ before: unknown; after: unknown }>(
      'select before, after from audit_event where action = $1 and entity_id = $2 order by occurred_at',
      [action, entityId],
    );

  it('prepara ADMIN, vendedor y un gestor de catálogo sin permisos de precio', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Gestor', 'ORGANIZATION') returning id",
      [ORG],
    );
    await f.q(
      `insert into role_permission (role_id, permission_key) values ($1, 'categoria.gestionar'),
         ($1, 'marca.gestionar'), ($1, 'producto.ver'), ($1, 'configuracion.gestionar')`,
      [role!.id],
    );
    manager = (await f.login((await f.createUser(role!.id, null)).username)).token;
  });

  it('categorías: dos niveles, nombre único por nivel, auditadas; el vendedor no crea', async () => {
    expect(
      (await f.request('POST', '/api/v1/categorias', seller, { name: 'Filtros' })).statusCode,
    ).toBe(403);
    const root = await f.request('POST', '/api/v1/categorias', manager, { name: '  Filtros ' });
    expect(root.statusCode, root.body).toBe(201);
    const parent = root.json<CategoryView>();
    expect(parent).toMatchObject({ name: 'Filtros', parentId: null });
    const child = await f.request('POST', '/api/v1/categorias', manager, {
      name: 'Aceite',
      parentId: parent.id,
    });
    expect(child.statusCode).toBe(201);
    const childId = child.json<CategoryView>().id;

    const code = async (payload: Record<string, unknown>) => {
      const res = await f.request('POST', '/api/v1/categorias', manager, payload);
      return [res.statusCode, res.json<ErrorBody>().error.code];
    };
    expect(await code({ name: 'filtros' })).toEqual([409, 'CATEGORY_EXISTS']);
    // El mismo nombre bajo otro padre sí vale.
    const motor = await f.request('POST', '/api/v1/categorias', manager, { name: 'Motor' });
    const other = await f.request('POST', '/api/v1/categorias', manager, {
      name: 'ACEITE',
      parentId: motor.json<CategoryView>().id,
    });
    expect(other.statusCode).toBe(201);
    expect(await code({ name: 'aceite', parentId: parent.id })).toEqual([409, 'CATEGORY_EXISTS']);
    expect(await code({ name: 'Nieto', parentId: childId })).toEqual([422, 'CATEGORY_DEPTH']);
    expect(
      await code({ name: 'Huérfana', parentId: '019a2b00-0000-7000-8000-00000000ffff' }),
    ).toEqual([422, 'CATEGORY_NOT_FOUND']);
    const [foreign] = await f.q<{ id: string }>(
      "insert into category (organization_id, name) values ($1, 'Ajena') returning id",
      [f.otherOrgId],
    );
    expect(await code({ name: 'Bajo ajena', parentId: foreign!.id })).toEqual([
      422,
      'CATEGORY_NOT_FOUND',
    ]);

    expect(await auditOf('category.created', parent.id)).toEqual([
      { before: null, after: { name: 'Filtros', parentId: null } },
    ]);
    const list = await f.request('GET', '/api/v1/categorias', seller);
    expect(list.statusCode).toBe(200);
    expect(list.json<CategoryView[]>().map((c) => c.name)).toEqual(
      expect.arrayContaining(['Aceite', 'Filtros']),
    );
    expect(list.json<CategoryView[]>().some((c) => c.name === 'Ajena')).toBe(false);
  });

  it('marcas: nombre único sin distinguir mayúsculas, auditadas; el vendedor las lista', async () => {
    expect((await f.request('POST', '/api/v1/marcas', seller, { name: 'Bosch' })).statusCode).toBe(
      403,
    );
    const res = await f.request('POST', '/api/v1/marcas', manager, { name: ' Bosch ' });
    expect(res.statusCode).toBe(201);
    const { id } = res.json<{ id: string; name: string }>();
    expect(res.json()).toEqual({ id, name: 'Bosch' });
    const again = await f.request('POST', '/api/v1/marcas', manager, { name: 'BOSCH' });
    expect(again.statusCode).toBe(409);
    expect(again.json<ErrorBody>().error.code).toBe('BRAND_EXISTS');
    expect(await auditOf('brand.created', id)).toEqual([
      { before: null, after: { name: 'Bosch' } },
    ]);
    const list = await f.request('GET', '/api/v1/marcas', seller);
    expect(list.json<{ name: string }[]>().map((b) => b.name)).toContain('Bosch');
  });

  it('margen de categoría: pide precio.editar, se fija y se quita; solo lo ve quien tiene margen.ver', async () => {
    const [cat] = await f.q<{ id: string }>(
      "insert into category (organization_id, name) values ($1, 'Frenos') returning id",
      [ORG],
    );
    const url = `/api/v1/categorias/${cat!.id}/margen-minimo`;
    expect((await f.request('PUT', url, manager, { minMargin: '0.3' })).statusCode).toBe(403);
    for (const minMargin of ['1', '-0.1', '0.12345', 0.3]) {
      expect(
        (await f.request('PUT', url, admin, { minMargin })).statusCode,
        String(minMargin),
      ).toBe(422);
    }
    const set = await f.request('PUT', url, admin, { minMargin: '0.3' });
    expect(set.statusCode).toBe(200);
    const fromAdmin = (await f.request('GET', '/api/v1/categorias', admin)).json<CategoryView[]>();
    expect(fromAdmin.find((c) => c.id === cat!.id)?.minMargin).toBe('0.3000');
    const fromSeller = (await f.request('GET', '/api/v1/categorias', seller)).json<
      CategoryView[]
    >();
    expect(fromSeller.find((c) => c.id === cat!.id)).not.toHaveProperty('minMargin');

    const [row] = await f.q<{ level: string; min_margin: string }>(
      'select level, min_margin from margin_policy where category_id = $1',
      [cat!.id],
    );
    expect(row).toEqual({ level: 'CATEGORY', min_margin: '0.3000' });
    expect((await f.request('PUT', url, admin, { minMargin: null })).statusCode).toBe(200);
    expect(await f.q('select 1 from margin_policy where category_id = $1', [cat!.id])).toEqual([]);

    const [foreign] = await f.q<{ id: string }>(
      "insert into category (organization_id, name) values ($1, 'Ajena 2') returning id",
      [f.otherOrgId],
    );
    const other = `/api/v1/categorias/${foreign!.id}/margen-minimo`;
    expect((await f.request('PUT', other, admin, { minMargin: '0.3' })).statusCode).toBe(404);
  });

  it('margen global: pide precio.editar, se lee con margen.ver, se audita y no se duplica', async () => {
    expect((await f.request('GET', '/api/v1/configuracion/margen', seller)).statusCode).toBe(403);
    const url = '/api/v1/configuracion/margen-global';
    expect((await f.request('PUT', url, manager, { minMargin: '0.2' })).statusCode).toBe(403);
    const first = await f.request('PUT', url, admin, { minMargin: '0.2' });
    expect(first.statusCode).toBe(200);
    expect(first.json<MarginSettings>().globalMinMargin).toBe('0.2000');
    await f.request('PUT', url, admin, { minMargin: '0.18' });
    // Igual valor con otra escritura: sin cambio ni auditoría.
    await f.request('PUT', url, admin, { minMargin: '0.1800' });
    const rows = await f.q<{ min_margin: string }>(
      "select min_margin from margin_policy where organization_id = $1 and level = 'GLOBAL'",
      [ORG],
    );
    expect(rows).toEqual([{ min_margin: '0.1800' }]);
    const audit = await f.q<{ n: string }>(
      `select count(*)::text as n from audit_event
        where action = 'margin_policy.changed' and organization_id = $1
          and coalesce(after, before)->>'level' = 'GLOBAL'`,
      [ORG],
    );
    expect(audit[0]!.n).toBe('2');
    const read = await f.request('GET', '/api/v1/configuracion/margen', admin);
    expect(read.json<MarginSettings>()).toMatchObject({ globalMinMargin: '0.1800' });
  });

  it('interruptor: pide configuracion.gestionar, guarda un booleano que ventas lee y se audita', async () => {
    const url = '/api/v1/configuracion/alerta-margen';
    expect(
      (await f.request('PUT', url, seller, { belowMarginRequiresAuthorization: true })).statusCode,
    ).toBe(403);
    expect(
      (await f.request('PUT', url, manager, { belowMarginRequiresAuthorization: 'sí' })).statusCode,
    ).toBe(422);
    const on = await f.request('PUT', url, manager, { belowMarginRequiresAuthorization: true });
    expect(on.statusCode).toBe(200);
    // El gestor no tiene margen.ver: lo cambia, pero la respuesta no trae ni el margen global ni el
    // interruptor ([SUPUESTO P-8]).
    expect(on.json<MarginSettings>()).toEqual({});
    const [setting] = await f.q<{ value: unknown }>(
      'select value from organization_setting where organization_id = $1 and key = $2',
      [ORG, SWITCH],
    );
    expect(setting!.value).toBe(true);
    // Repetir el mismo valor no deja otro evento.
    await f.request('PUT', url, manager, { belowMarginRequiresAuthorization: true });
    const off = await f.request('PUT', url, admin, { belowMarginRequiresAuthorization: false });
    expect(off.json<MarginSettings>().belowMarginRequiresAuthorization).toBe(false);
    const audit = await f.q<{ before: unknown; after: unknown }>(
      `select before, after from audit_event
        where action = 'setting.changed' and organization_id = $1 and after->>'key' = $2
        order by occurred_at`,
      [ORG, SWITCH],
    );
    expect(audit.map((a) => a.after)).toEqual([
      { key: SWITCH, value: true },
      { key: SWITCH, value: false },
    ]);
    expect(audit[1]!.before).toEqual({ key: SWITCH, value: true });
  });
});
