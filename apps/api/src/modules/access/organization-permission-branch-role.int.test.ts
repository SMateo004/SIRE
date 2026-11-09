import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { PROBE_BASE, SC1, SELLER_ROLE_ID, useIdorFixture } from '../../testing/idor-fixture.js';

// Fija lo que pasa hoy. Es una decisión pendiente para el HITO 4, anotada en PLAN.md: si cambia la
// regla, este test tiene que cambiar con ella.
describe('permiso de organización otorgado por un rol de sucursal', () => {
  const f = useIdorFixture();

  it('Vendedor tiene producto.ver por su rol de sucursal, pero hoy no le es efectivo', async () => {
    expect(
      await f.q(
        `select r.scope from role r join role_permission p on p.role_id = r.id
         where r.id = $1 and p.permission_key = 'producto.ver'`,
        [SELLER_ROLE_ID],
      ),
    ).toEqual([{ scope: 'BRANCH' }]);

    const { token } = await f.login((await f.createSeller()).username);
    expect((await f.get(`${PROBE_BASE}/${SC1.id}`, token)).statusCode).toBe(200);
    expect((await f.get(`${PROBE_BASE}/organizacion/producto`, token)).statusCode).toBe(403);
  });

  it('con un rol de organización el mismo permiso sí vale', async () => {
    const token = await f.adminToken();
    expect((await f.get(`${PROBE_BASE}/organizacion/producto`, token)).statusCode).toBe(200);
  });
});
