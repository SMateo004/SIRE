import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { PROBE_BASE, SC1, SELLER_ROLE_ID, useIdorFixture } from '../../testing/idor-fixture.js';

// ADR-006 §4: un rol de sucursal no otorga permisos de organización. Hasta 0017 (2026-11-19) el
// Vendedor tenía producto.ver en su rol de sucursal sin efecto; desde entonces le llega por el rol de
// organización "Consulta de catálogo". La regla sigue igual y se prueba con un rol hecho a mano.
describe('permiso de organización otorgado por un rol de sucursal', () => {
  const f = useIdorFixture();

  it('un permiso de organización en un rol de sucursal no tiene efecto', async () => {
    const [role] = await f.q<{ id: string }>(
      "insert into role (organization_id, name, scope) values ($1, 'Caja con catálogo', 'BRANCH') returning id",
      [DEV_SEED.organization.id],
    );
    await f.q(
      "insert into role_permission (role_id, permission_key) values ($1, 'stock.ver'), ($1, 'producto.ver')",
      [role!.id],
    );
    const { token } = await f.login((await f.createUser(role!.id, SC1.id)).username);
    expect((await f.get(`${PROBE_BASE}/${SC1.id}`, token)).statusCode).toBe(200);
    expect((await f.get(`${PROBE_BASE}/organizacion/producto`, token)).statusCode).toBe(403);
  });

  it('el Vendedor ya no lo tiene en su rol de sucursal y lo recibe por su rol de organización', async () => {
    expect(
      await f.q(
        `select r.scope from role r join role_permission p on p.role_id = r.id
         where r.id = $1 and p.permission_key = 'producto.ver'`,
        [SELLER_ROLE_ID],
      ),
    ).toEqual([]);
    const { token } = await f.login((await f.createSeller()).username);
    expect((await f.get(`${PROBE_BASE}/${SC1.id}`, token)).statusCode).toBe(200);
    expect((await f.get(`${PROBE_BASE}/organizacion/producto`, token)).statusCode).toBe(200);
  });

  it('con un rol de organización el mismo permiso sí vale', async () => {
    const token = await f.adminToken();
    expect((await f.get(`${PROBE_BASE}/organizacion/producto`, token)).statusCode).toBe(200);
  });
});
