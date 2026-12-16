// Alta y edición de productos contra la API real y PostgreSQL (ADR-027 §1, §2, §6 y §7; D-07;
// ADR-017): SKU generado, códigos que se agregan y se quitan, categoría, marca, unidad, atributos,
// ubicación inicial por sucursal y margen mínimo del producto.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const SC1 = DEV_SEED.branches.find((b) => b.code === 'SC1')!;
const SC2 = DEV_SEED.branches.find((b) => b.code === 'SC2')!;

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
  locations: { branchId: string; location: string }[];
  minMargin?: string | null;
}

interface ErrorBody {
  error: { code: string; issues?: { path: string; message: string }[] };
}

describe('alta y edición de productos', () => {
  const f = useIdorFixture();
  let admin: string;
  let seller: string;
  // producto.crear, producto.editar y producto.ver, sin precio.editar ni margen.ver.
  let editor: string;
  const ids = { brand: '', filters: '', brakes: '', unit: '', foreignBrand: '', inactive: '' };

  const post = (token: string, payload: Record<string, unknown>) =>
    f.request('POST', '/api/v1/productos', token, payload);
  const patch = (token: string, id: string, payload: Record<string, unknown>) =>
    f.request('PATCH', `/api/v1/productos/${id}`, token, payload);
  const created = async (payload: Record<string, unknown>) => {
    const res = await post(admin, payload);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<ProductView>();
  };
  const auditOf = (id: string, action: string) =>
    f.q<{ before: unknown; after: unknown; reason: string | null }>(
      'select before, after, reason from audit_event where entity_id = $1 and action = $2 order by occurred_at',
      [id, action],
    );

  it('prepara usuarios, marca, categorías, unidad, atributos y una sucursal inactiva', async () => {
    admin = await f.adminToken();
    seller = (await f.login((await f.createSeller()).username)).token;
    const one = async (sql: string, values: unknown[]) =>
      (await f.q<{ id: string }>(`${sql} returning id`, values))[0]!.id;
    const editorRole = await one(
      "insert into role (organization_id, name, scope) values ($1, 'Catálogo', 'ORGANIZATION')",
      [ORG],
    );
    await f.q(
      `insert into role_permission (role_id, permission_key) values
         ($1, 'producto.ver'), ($1, 'producto.crear'), ($1, 'producto.editar')`,
      [editorRole],
    );
    editor = (await f.login((await f.createUser(editorRole, null)).username)).token;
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
    ids.inactive = await one(
      "insert into branch (organization_id, code, name, active) values ($1, 'CER', 'Cerrada', false)",
      [ORG],
    );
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

  it('sin producto.crear: 403; el vendedor tampoco edita, pero ve el producto sin margen', async () => {
    expect((await post(seller, { name: 'X' })).statusCode).toBe(403);
    const { id } = await created({ name: 'Bujía', minMargin: '0.25' });
    expect((await patch(seller, id, { name: 'Otra' })).statusCode).toBe(403);
    const seen = await f.request('GET', `/api/v1/productos/${id}`, seller);
    expect(seen.statusCode).toBe(200);
    expect(seen.json<ProductView>()).not.toHaveProperty('minMargin');
    const fromAdmin = await f.request('GET', `/api/v1/productos/${id}`, admin);
    expect(fromAdmin.json<ProductView>().minMargin).toBe('0.2500');
  });

  it('alta sin SKU: lo genera la base, queda buscable y nace con precio pendiente', async () => {
    const body = await created({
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
    expect(body).toMatchObject({
      name: 'Filtro de aceite',
      brandId: ids.brand,
      categoryId: ids.filters,
      unitId: ids.unit,
      status: 'ACTIVE',
      priceStatus: 'PRICE_PENDING',
      attributes: { diametro_mm: 76, rosca: 'M20' },
      locations: [],
      minMargin: null,
    });
    expect(body.sku).toMatch(/^SIS-\d{7}$/);
    // En el orden del tipo (el del enum): interno, OEM, proveedor, EAN, otro.
    expect(body.codes).toEqual([
      { type: 'INTERNAL', code: body.sku },
      { type: 'OEM', code: '0 986-AF 0143' },
      { type: 'EAN', code: '4047024123456' },
    ]);
    const audit = await auditOf(body.id, 'product.created');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ sku: body.sku, name: 'Filtro de aceite' });
  });

  it('alta con SKU informado lo conserva; repetido o con un EAN ajeno: 409', async () => {
    expect((await created({ sku: 'BOS-001', name: 'A' })).sku).toBe('BOS-001');
    const again = await post(admin, { sku: 'bos 001', name: 'B' });
    // El SKU difiere en texto pero normaliza igual: lo rechaza el código INTERNAL único.
    expect(again.statusCode).toBe(409);
    expect(again.json<ErrorBody>().error.code).toBe('PRODUCT_CODE_TAKEN');
    const ean = await post(admin, { name: 'C', codes: [{ type: 'EAN', code: '4047024123456' }] });
    expect(ean.statusCode).toBe(409);
    // Un OEM repetido entre productos sí vale (ADR-027 §2).
    const oem = await post(admin, { name: 'D', codes: [{ type: 'OEM', code: '0986AF0143' }] });
    expect(oem.statusCode).toBe(201);
  });

  it('validación: 422 con el campo que falla', async () => {
    const issues = async (payload: Record<string, unknown>) => {
      const res = await post(admin, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(422);
      return res.json<ErrorBody>().error.issues?.map((i) => i.path) ?? [];
    };
    await issues({});
    await issues({ name: '   ' });
    // El precio sí entra desde el alta en un paso; un campo desconocido, no.
    await issues({ name: 'X', costo: '10' });
    await issues({ name: 'X', price: '0' });
    await issues({ name: 'X', codes: [{ type: 'INTERNAL', code: 'Z' }] });
    for (const minMargin of ['1', '-0.1', '0.12345', 0.2]) await issues({ name: 'X', minMargin });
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

  it('ubicación inicial: una por sucursal, normalizada, solo en sucursales activas de la organización', async () => {
    const body = await created({
      name: 'Amortiguador',
      locations: [
        { branchId: SC1.id, location: ' a-1  estante 3 ' },
        { branchId: SC2.id, location: 'B-2' },
      ],
    });
    expect(body.locations).toEqual(
      [
        { branchId: SC1.id, location: 'A-1 ESTANTE 3' },
        { branchId: SC2.id, location: 'B-2' },
      ].sort((a, b) => a.branchId.localeCompare(b.branchId)),
    );
    const rows = await f.q<{ n: string }>(
      'select count(*)::text as n from product_branch where product_id = $1',
      [body.id],
    );
    expect(rows[0]!.n).toBe('2');

    const code = async (payload: Record<string, unknown>) => {
      const res = await post(admin, { name: 'Ubicación', ...payload });
      return [res.statusCode, res.json<ErrorBody>().error.code];
    };
    const twice = [
      { branchId: SC1.id, location: 'A' },
      { branchId: SC1.id, location: 'B' },
    ];
    expect(await code({ locations: twice })).toEqual([422, 'DUPLICATE_BRANCH']);
    expect(await code({ locations: [{ branchId: ids.inactive, location: 'A' }] })).toEqual([
      422,
      'BRANCH_NOT_FOUND',
    ]);
    const [foreign] = await f.q<{ id: string }>(
      "insert into branch (organization_id, code, name) values ($1, 'AJ1', 'Ajena') returning id",
      [f.otherOrgId],
    );
    expect(await code({ locations: [{ branchId: foreign!.id, location: 'A' }] })).toEqual([
      422,
      'BRANCH_NOT_FOUND',
    ]);
    // Fuerza restaurada (antes se rechazaba con LOCATION_NOT_ZONE): escribir «en tránsito» como zona
    // no puede dejar al producto en la ubicación virtual. Las zonas se guardan en mayúsculas y la
    // virtual en minúsculas (migración 0030), así que es otra fila y de tipo ZONE.
    const transitRes = await post(admin, {
      name: 'Zona con nombre de tránsito',
      locations: [{ branchId: SC1.id, location: 'en tránsito' }],
    });
    expect(transitRes.statusCode).toBe(201);
    const placed = await f.q<{ kind: string; code: string }>(
      `select l.kind, l.code from product_branch pb join location l on l.id = pb.location_id
        where pb.product_id = $1`,
      [transitRes.json<{ id: string }>().id],
    );
    expect(placed).toEqual([{ kind: 'ZONE', code: 'EN TRÁNSITO' }]);
    // Ninguno de los rechazos dejó un producto a medias.
    const left = await f.q<{ n: string }>(
      "select count(*)::text as n from product where organization_id = $1 and name = 'Ubicación'",
      [ORG],
    );
    expect(left[0]!.n).toBe('0');
  });

  it('edición de ubicación: la misma no cambia nada, otra es reubicación (409), una sucursal nueva se agrega', async () => {
    const body = await created({
      name: 'Radiador',
      locations: [{ branchId: SC1.id, location: 'C-1' }],
    });
    const same = await patch(admin, body.id, {
      locations: [{ branchId: SC1.id, location: 'c-1' }],
    });
    expect(same.statusCode).toBe(200);
    expect(await auditOf(body.id, 'product.updated')).toEqual([]);
    const moved = await patch(admin, body.id, {
      locations: [{ branchId: SC1.id, location: 'D-9' }],
    });
    expect(moved.statusCode).toBe(409);
    expect(moved.json<ErrorBody>().error.code).toBe('LOCATION_MISMATCH');
    const added = await patch(admin, body.id, {
      locations: [{ branchId: SC2.id, location: 'E-5' }],
    });
    expect(added.statusCode).toBe(200);
    expect(added.json<ProductView>().locations).toHaveLength(2);
    const audit = await auditOf(body.id, 'product.updated');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.before).toEqual({ locations: [`${SC1.id}:C-1`] });
    expect((audit[0]!.after as { locations: string[] }).locations.sort()).toEqual(
      [`${SC1.id}:C-1`, `${SC2.id}:E-5`].sort(),
    );
  });

  it('códigos: se agregan y se quitan; quitar uno que no tiene es 422 y no deja cambios', async () => {
    const body = await created({
      sku: 'COD-1',
      name: 'Pastilla',
      codes: [{ type: 'OEM', code: 'OLD-1' }],
    });
    const res = await patch(admin, body.id, {
      addCodes: [{ type: 'SUPPLIER', code: 'PROV-9' }],
      removeCodes: [{ type: 'OEM', code: 'old 1' }],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<ProductView>().codes).toEqual([
      { type: 'INTERNAL', code: 'COD-1' },
      { type: 'SUPPLIER', code: 'PROV-9' },
    ]);
    const missing = await patch(admin, body.id, {
      name: 'No debería quedar',
      removeCodes: [{ type: 'OEM', code: 'NO-EXISTE' }],
    });
    expect(missing.statusCode).toBe(422);
    expect(missing.json<ErrorBody>().error.code).toBe('CODE_NOT_FOUND');
    const after = await f.request('GET', `/api/v1/productos/${body.id}`, admin);
    expect(after.json<ProductView>().name).toBe('Pastilla');
    // El interno es el SKU: no se quita ni se agrega por aquí.
    const internal = await patch(admin, body.id, {
      removeCodes: [{ type: 'INTERNAL', code: 'COD-1' }],
    });
    expect(internal.statusCode).toBe(422);
    // Agregar uno que ya tiene: 422.
    const dup = await patch(admin, body.id, { addCodes: [{ type: 'SUPPLIER', code: 'prov 9' }] });
    expect(dup.statusCode).toBe(422);
    // Quitar y volver a agregar el mismo en una edición vale: primero se quita.
    const swap = await patch(admin, body.id, {
      removeCodes: [{ type: 'SUPPLIER', code: 'PROV-9' }],
      addCodes: [{ type: 'SUPPLIER', code: 'PROV 9' }],
    });
    expect(swap.statusCode).toBe(200);
    // La edición ya no acepta el reemplazo completo.
    expect((await patch(admin, body.id, { codes: [] })).statusCode).toBe(422);
  });

  it('edición: cambia campos, combina atributos y audita solo lo cambiado', async () => {
    const body = await created({ sku: 'EDIT-1', name: 'Pastilla', attributes: { rosca: 'M20' } });
    const res = await patch(editor, body.id, {
      name: 'Pastilla de freno',
      categoryId: ids.brakes,
      attributes: { rosca: 'M22' },
      reason: 'Ficha corregida',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<ProductView>()).toMatchObject({
      sku: 'EDIT-1',
      name: 'Pastilla de freno',
      categoryId: ids.brakes,
      attributes: { rosca: 'M22' },
    });
    expect(await auditOf(body.id, 'product.updated')).toEqual([
      {
        before: { name: 'Pastilla', categoryId: null, attributes: { rosca: 'M20' } },
        after: { name: 'Pastilla de freno', categoryId: ids.brakes, attributes: { rosca: 'M22' } },
        reason: 'Ficha corregida',
      },
    ]);
    // null quita el atributo; se descontinúa, no se borra.
    const removed = await patch(admin, body.id, {
      attributes: { rosca: null },
      status: 'DISCONTINUED',
    });
    expect(removed.json<ProductView>()).toMatchObject({ attributes: {}, status: 'DISCONTINUED' });
  });

  it('edición: categoría con obligatorio exige el atributo; el SKU no se edita; sin cambios es 422', async () => {
    const { id } = await created({ name: 'Sin categoría' });
    const missing = await patch(admin, id, { categoryId: ids.filters });
    expect(missing.statusCode).toBe(422);
    expect(missing.json<ErrorBody>().error.issues?.map((i) => i.path)).toEqual([
      'attributes.diametro_mm',
    ]);
    const ok = await patch(admin, id, { categoryId: ids.filters, attributes: { diametro_mm: 80 } });
    expect(ok.statusCode).toBe(200);
    expect((await patch(admin, id, { sku: 'NUEVO' })).statusCode).toBe(422);
    expect((await patch(admin, id, {})).statusCode).toBe(422);
    expect((await patch(admin, id, { reason: 'solo motivo' })).statusCode).toBe(422);
  });

  it('una edición que no cambia nada no deja auditoría', async () => {
    const { id } = await created({ name: 'Igual' });
    expect((await patch(admin, id, { name: 'Igual' })).statusCode).toBe(200);
    expect(await auditOf(id, 'product.updated')).toEqual([]);
  });

  it('margen mínimo del producto: pide precio.editar, se fija, cambia, se quita y se audita aparte', async () => {
    // Sin precio.editar: ni al crear ni al editar, aunque tenga producto.crear y producto.editar.
    const denied = await post(editor, { name: 'Sin permiso', minMargin: '0.2' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json<ErrorBody>().error.code).toBe('MARGIN_PERMISSION_REQUIRED');
    const { id } = await created({ name: 'Con margen', minMargin: '0.2' });
    expect((await patch(editor, id, { minMargin: '0.3' })).statusCode).toBe(403);
    // El editor sin margen.ver tampoco lo ve en la respuesta.
    const edited = await patch(editor, id, { name: 'Con margen 2' });
    expect(edited.statusCode).toBe(200);
    expect(edited.json<ProductView>()).not.toHaveProperty('minMargin');

    const raised = await patch(admin, id, { minMargin: '0.3' });
    expect(raised.json<ProductView>().minMargin).toBe('0.3000');
    // El mismo valor escrito distinto no cambia nada.
    expect((await patch(admin, id, { minMargin: '0.30' })).statusCode).toBe(200);
    const cleared = await patch(admin, id, { minMargin: null });
    expect(cleared.json<ProductView>().minMargin).toBeNull();

    const policies = await f.q('select 1 from margin_policy where product_id = $1', [id]);
    expect(policies).toEqual([]);
    const audit = await f.q<{ before: unknown; after: unknown }>(
      `select before, after from audit_event
        where action = 'margin_policy.changed'
          and (after->>'productId' = $1 or before->>'productId' = $1)
        order by occurred_at`,
      [id],
    );
    const policy = (minMargin: string) => ({
      level: 'PRODUCT',
      productId: id,
      categoryId: null,
      minMargin,
    });
    expect(audit.map((a) => [a.before, a.after])).toEqual([
      [null, policy('0.2')],
      [policy('0.2000'), policy('0.3')],
      [policy('0.3000'), null],
    ]);
    // El margen no entra en product.updated.
    for (const row of await auditOf(id, 'product.updated')) {
      expect(JSON.stringify(row)).not.toContain('minMargin');
    }
  });

  it('producto de otra organización: 404 al ver y al editar', async () => {
    const [other] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'AJENO-P', 'Ajeno') returning id",
      [f.otherOrgId],
    );
    expect((await f.request('GET', `/api/v1/productos/${other!.id}`, admin)).statusCode).toBe(404);
    expect((await patch(admin, other!.id, { name: 'Mío' })).statusCode).toBe(404);
    expect((await patch(admin, other!.id, { minMargin: '0.1' })).statusCode).toBe(404);
  });

  it('el alta guarda quién y cuándo: la ficha y la búsqueda lo muestran', async () => {
    const before = Date.now();
    const made = await created({
      name: 'Rótula Fecha Creador',
      codes: [{ type: 'OEM', code: 'RFC-0027' }],
    });
    const sheet = (await f.request('GET', `/api/v1/productos/${made.id}`, seller)).json<{
      createdAt: string;
      createdBy: { id: string; username: string } | null;
    }>();
    // Quien dio de alta es el mismo actor que deja la auditoría product.created.
    const [actor] = await f.q<{ username: string }>(
      `select u.username from audit_event e join app_user u on u.id = e.actor_user_id
       where e.entity_id = $1 and e.action = 'product.created'`,
      [made.id],
    );
    expect(sheet.createdBy?.username).toBe(actor!.username);
    expect(Date.parse(sheet.createdAt)).toBeGreaterThanOrEqual(before - 5_000);

    const found = await f.request('GET', '/api/v1/catalog/search?q=RFC-0027', seller);
    expect(found.statusCode, found.body).toBe(200);
    const [hit] = found.json<{
      items: { id: string; createdAt: string; createdBy: string | null }[];
    }>().items;
    expect(hit).toMatchObject({
      id: made.id,
      createdAt: sheet.createdAt,
      createdBy: actor!.username,
    });

    // Un producto insertado sin creador (como los anteriores a la migración 0028) viaja con null.
    const [legacy] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'SIN-CREADOR', 'Sin creador') returning id",
      [ORG],
    );
    const old = (await f.request('GET', `/api/v1/productos/${legacy!.id}`, admin)).json<{
      createdBy: unknown;
    }>();
    expect(old.createdBy).toBeNull();
  });
});
