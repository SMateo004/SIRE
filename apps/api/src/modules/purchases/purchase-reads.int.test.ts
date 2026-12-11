import { PERMISSIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

// Lectura de una compra y lo que queda escrito (huecos hallados por mutación, OLEADA 6): quién puede
// ver una compra de otra sucursal, 404 de una compra que no existe, numeración de líneas y costos
// adicionales guardados.

const ORG = DEV_SEED.organization.id;
const [CENTRAL, SC1] = DEV_SEED.branches;

describe('compras: lectura y filas guardadas', () => {
  const f = useIdorFixture();
  let admin: string;
  let seq = 0;

  const newProduct = async () => {
    const [row] = await f.q<{ id: string }>(
      'insert into product (organization_id, sku, name) values ($1, $2, $3) returning id',
      [ORG, `PRD-${Date.now()}-${++seq}`, `Repuesto lectura ${seq}`],
    );
    return row!.id;
  };
  const userWith = async (permissions: string[], branchId: string = CENTRAL.id) => {
    const organizationScoped = permissions.some(
      (key) => PERMISSIONS.find((p) => p.key === key)?.scope === 'ORGANIZATION',
    );
    const [role] = await f.q<{ id: string }>(
      'insert into role (organization_id, name, scope) values ($1, $2, $3) returning id',
      [ORG, `Rol lectura ${Date.now()}-${++seq}`, organizationScoped ? 'ORGANIZATION' : 'BRANCH'],
    );
    for (const key of permissions) {
      await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
        role!.id,
        key,
      ]);
    }
    const user = await f.createUser(role!.id, organizationScoped ? null : branchId);
    return (await f.login(user.username)).token;
  };
  const buy = async (branchId: string, items: number, extras: number) => {
    const body = {
      branchId,
      items: await Promise.all(
        Array.from({ length: items }, async (_, i) => ({
          productId: await newProduct(),
          quantity: '2',
          unitCost: '10',
          location: `L-${seq}-${i}`,
        })),
      ),
      extraCosts: Array.from({ length: extras }, () => ({
        kind: 'FREIGHT',
        amount: '1.00',
        allocation: 'BY_VALUE',
      })),
    };
    const res = await f.request('POST', '/api/v1/compras', admin, body);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  };

  it('prepara el ADMIN', async () => {
    admin = await f.adminToken();
  });

  it('las líneas se numeran desde 1 y cada costo adicional queda guardado', async () => {
    const id = await buy(CENTRAL.id, 2, 1);
    const lines = await f.q<{ n: number }>(
      'select line_number as n from purchase_item where purchase_id = $1 order by line_number',
      [id],
    );
    expect(lines.map((l) => Number(l.n))).toEqual([1, 2]);
    const [extra] = await f.q<{ n: string }>(
      'select count(*)::text as n from purchase_extra_cost where purchase_id = $1',
      [id],
    );
    expect(extra!.n).toBe('1');
    const none = await buy(CENTRAL.id, 1, 0);
    const [zero] = await f.q<{ n: string }>(
      'select count(*)::text as n from purchase_extra_cost where purchase_id = $1',
      [none],
    );
    expect(zero!.n).toBe('0');
  });

  it('una compra que no existe da 404', async () => {
    const res = await f.get('/api/v1/compras/018f0000-0000-7000-8000-00000000dead', admin);
    expect(res.statusCode).toBe(404);
  });

  it('ver una compra exige registrar_costo o recepcionar; solo con compra.crear no basta', async () => {
    const central = await buy(CENTRAL.id, 1, 0);
    const norte = await buy(SC1.id, 1, 0);
    const costBuyer = await userWith(['stock.ver', 'compra.crear', 'compra.registrar_costo']);
    expect((await f.get(`/api/v1/compras/${central}`, costBuyer)).statusCode).toBe(200);
    expect((await f.get(`/api/v1/compras/${norte}`, costBuyer)).statusCode).toBe(200);

    const receiver = await userWith(['stock.ver', 'compra.crear', 'compra.recepcionar']);
    expect((await f.get(`/api/v1/compras/${norte}`, receiver)).statusCode).toBe(200);

    const nobody = await userWith(['stock.ver', 'compra.crear']);
    for (const id of [central, norte]) {
      expect([403, 404]).toContain((await f.get(`/api/v1/compras/${id}`, nobody)).statusCode);
    }
  });
});
