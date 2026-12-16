// Aviso en Compras cuando el costo nuevo deja el precio vigente bajo el margen mínimo, con la misma
// función de margen que el cambio de precio y la venta. Cargas 16 % (D-04) y mínimo global 20 %: con
// precio 156,25 Bs el margen es exactamente 20 % si el costo promedio es 100.
import { randomUUID } from 'node:crypto';
import { PERMISSIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const [CENTRAL, SC1] = DEV_SEED.branches;
const BUYER = ['compra.crear', 'compra.registrar_costo', 'compra.confirmar', 'compra.recepcionar'];

interface Warning {
  productId: string;
  price: string;
  margin: string;
  minMargin: string;
  level: string;
}
interface Body {
  marginWarnings?: Warning[];
}

describe('compras: aviso de margen', () => {
  const f = useIdorFixture();
  let admin: string;
  let seq = 0;

  const newProduct = async (price: string | null = '156.25') => {
    const res = await f.request('POST', '/api/v1/productos', admin, {
      name: `Repuesto margen ${++seq}`,
      locations: [
        { branchId: CENTRAL.id, location: 'M-1' },
        { branchId: SC1.id, location: 'M-1' },
      ],
    });
    expect(res.statusCode, res.body).toBe(201);
    const { id } = res.json<{ id: string }>();
    if (price !== null) {
      // Sin costo todavía no hay margen que juzgar: se aprueba sin confirmación.
      const set = await f.request('POST', `/api/v1/productos/${id}/precio`, admin, { price });
      expect(set.statusCode, set.body).toBe(201);
    }
    return id;
  };

  const body = (
    items: [productId: string, quantity: string, unitCost: string][],
    branchId: string = CENTRAL.id,
    extraCosts: Record<string, string>[] = [],
  ) => ({
    branchId,
    items: items.map(([productId, quantity, unitCost]) => ({ productId, quantity, unitCost })),
    extraCosts,
  });
  const buy = async (payload: Record<string, unknown>, token = admin) => {
    const res = await f.request('POST', '/api/v1/compras', token, payload);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<Body>();
  };
  const preview = (payload: Record<string, unknown>, token = admin) =>
    f.request('POST', '/api/v1/compras/vista-margen', token, payload);
  const previewed = async (payload: Record<string, unknown>) => {
    const res = await preview(payload);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<Body>().marginWarnings!;
  };

  const userWith = async (permissions: string[]) => {
    const organizationScoped = permissions.some(
      (key) => PERMISSIONS.find((p) => p.key === key)?.scope === 'ORGANIZATION',
    );
    const [role] = await f.q<{ id: string }>(
      'insert into role (organization_id, name, scope) values ($1, $2, $3) returning id',
      [ORG, `Rol margen ${++seq}`, organizationScoped ? 'ORGANIZATION' : 'BRANCH'],
    );
    for (const key of permissions) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    const user = await f.createUser(role!.id, organizationScoped ? null : CENTRAL.id);
    return { roleId: role!.id, token: (await f.login(user.username)).token };
  };

  const setScope = async (value: string) => {
    const res = await f.request('PUT', '/api/v1/configuracion/reglas/marginScope', admin, {
      value,
      reason: 'prueba del aviso',
    });
    expect(res.statusCode, res.body).toBe(200);
  };

  it('prepara el ADMIN y el margen mínimo global de 20 %', async () => {
    admin = await f.adminToken();
    const res = await f.request('PUT', '/api/v1/configuracion/margen-global', admin, {
      minMargin: '0.2',
    });
    expect(res.statusCode, res.body).toBe(200);
  });

  it('justo en el mínimo no avisa; al subir el costo promedio avisa, y la vista previa dice lo mismo', async () => {
    const p = await newProduct();
    expect(await previewed(body([[p, '10', '100']]))).toEqual([]);
    expect((await buy(body([[p, '10', '100']]))).marginWarnings).toEqual([]);

    // Promedio proyectado (10 × 100 + 10 × 120) / 20 = 110: margen 13,6 %.
    const counts = () =>
      f.q(
        'select (select count(*) from purchase)::text as p, (select count(*) from stock_movement)::text as m, (select count(*) from cost_history)::text as h',
      );
    const before = await counts();
    const foreseen = await previewed(body([[p, '10', '120']]));
    expect(await counts()).toEqual(before);
    expect(foreseen).toHaveLength(1);
    expect(foreseen[0]).toMatchObject({ productId: p, level: 'GLOBAL' });
    expect(Number(foreseen[0]!.price)).toBe(156.25);
    expect(Number(foreseen[0]!.margin)).toBe(0.136);
    expect(Number(foreseen[0]!.minMargin)).toBe(0.2);

    const registered = await buy(body([[p, '10', '120']]));
    expect(registered.marginWarnings).toEqual(foreseen);
  });

  it('cuenta el costo real prorrateado y las dos líneas del mismo repuesto', async () => {
    const withFreight = await newProduct();
    const freight = [{ kind: 'FREIGHT', amount: '10', allocation: 'BY_UNIT' }];
    // Real 101: margen 19,36 %.
    const payload = body([[withFreight, '10', '100']], CENTRAL.id, freight);
    expect((await previewed(payload)).map((w) => Number(w.margin))).toEqual([0.1936]);
    expect((await buy(payload)).marginWarnings!.map((w) => Number(w.margin))).toEqual([0.1936]);

    // 90 y 150 por mitades: promedio 120, margen 7,2 %. Una sola vez por repuesto.
    const twice = await newProduct();
    const lines = body([
      [twice, '10', '90'],
      [twice, '10', '150'],
    ]);
    expect((await previewed(lines)).map((w) => Number(w.margin))).toEqual([0.072]);
    expect((await buy(lines)).marginWarnings!.map((w) => Number(w.margin))).toEqual([0.072]);
  });

  it('sin precio vigente no hay aviso; con varios repuestos avisa solo del que queda mal', async () => {
    const noPrice = await newProduct(null);
    const fine = await newProduct();
    const bad = await newProduct();
    const payload = body([
      [noPrice, '1', '999'],
      [fine, '1', '50'],
      [bad, '1', '130'],
    ]);
    expect((await previewed(payload)).map((w) => w.productId)).toEqual([bad]);
    expect((await buy(payload)).marginWarnings!.map((w) => w.productId)).toEqual([bad]);
  });

  it('solo mira la sucursal de la compra, y respeta pricing.margin_scope', async () => {
    const p = await newProduct();
    // SC1 queda bajo el mínimo; una compra buena en la central no la vuelve a avisar.
    expect((await buy(body([[p, '1', '130']], SC1.id))).marginWarnings).toHaveLength(1);
    expect((await buy(body([[p, '1', '50']]))).marginWarnings).toEqual([]);

    await setScope('CENTRAL_ONLY');
    expect(await previewed(body([[p, '1', '200']], SC1.id))).toEqual([]);
    expect((await buy(body([[p, '1', '200']], SC1.id))).marginWarnings).toEqual([]);
    expect((await buy(body([[p, '1', '300']]))).marginWarnings).toHaveLength(1);
    await setScope('ANY_BRANCH');
    expect(await previewed(body([[p, '1', '200']], SC1.id))).toHaveLength(1);
  });

  it('sin margen.ver no viaja ni el campo y la vista previa es 403', async () => {
    const p = await newProduct();
    const { token } = await userWith(BUYER);
    const registered = await buy(body([[p, '1', '500']]), token);
    expect(registered).not.toHaveProperty('marginWarnings');
    expect((await preview(body([[p, '1', '500']]), token)).statusCode).toBe(403);
  });

  it('la respuesta repetida (idempotencia) pierde el aviso si ya no tiene margen.ver', async () => {
    const p = await newProduct();
    const { roleId, token } = await userWith([...BUYER, 'margen.ver']);
    const key = randomUUID();
    const send = () =>
      f.app.inject({
        method: 'POST',
        url: '/api/v1/compras',
        remoteAddress: f.nextIp(),
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
        payload: body([[p, '1', '500']]),
      });
    expect((await send()).json<Body>().marginWarnings).toHaveLength(1);
    await f.q("delete from role_permission where role_id = $1 and permission_key = 'margen.ver'", [
      roleId,
    ]);
    const replay = await send();
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).not.toHaveProperty('marginWarnings');
  });

  it('la vista previa exige los permisos de la compra y una sesión', async () => {
    const p = await newProduct();
    const payload = body([[p, '1', '500']]);
    const without = (missing: string) =>
      userWith([...BUYER.filter((k) => k !== missing), 'margen.ver']);
    const noCost = await without('compra.registrar_costo');
    expect((await preview(payload, noCost.token)).statusCode).toBe(403);
    const noConfirm = await without('compra.confirmar');
    expect((await preview(payload, noConfirm.token)).statusCode).toBe(403);
    const noBranch = await without('compra.recepcionar');
    expect((await preview(payload, noBranch.token)).statusCode).toBe(404);
    const anonymous = await f.app.inject({
      method: 'POST',
      url: '/api/v1/compras/vista-margen',
      payload,
    });
    expect(anonymous.statusCode).toBe(401);
  });
});
