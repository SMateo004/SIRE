import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { appRoutes } from '../../testing/app-routes.js';
import { PROBE_BASE, SC1, useIdorFixture } from '../../testing/idor-fixture.js';

describe('datos de los tests IDOR (B6-15)', () => {
  const f = useIdorFixture();

  it('hay una segunda organización con su sucursal y su usuario', async () => {
    expect(
      await f.q('select organization_id from branch where id = $1', [f.otherBranchId]),
    ).toEqual([{ organization_id: f.otherOrgId }]);
    expect(
      await f.q('select organization_id from app_user where id = $1', [f.otherUserId]),
    ).toEqual([{ organization_id: f.otherOrgId }]);
  });

  it('el controlador de prueba responde aquí y no existe en la API real', async () => {
    const { token } = await f.login((await f.createSeller()).username);
    expect((await f.get(`${PROBE_BASE}/${SC1.id}`, token)).statusCode).toBe(200);
    expect((await appRoutes()).filter((route) => route.path.includes('solo-test'))).toEqual([]);
  });
});
