import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PROBE_BASE, SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';

describe('aislamiento entre sucursales y organizaciones (B6-16)', () => {
  const f = useIdorFixture();

  it.each([
    ['con la sucursal en la URL', ''],
    ['con la sucursal al cargar el recurso', '/recurso'],
  ])('%s: vendedor de SC1 pidiendo SC2 da el mismo 404 que un id inexistente', async (_c, sub) => {
    const { token } = await f.login((await f.createSeller()).username);
    expect((await f.get(`${PROBE_BASE}${sub}/${SC1.id}`, token)).statusCode).toBe(200);
    const other = await f.get(`${PROBE_BASE}${sub}/${SC2.id}`, token);
    const missing = await f.get(`${PROBE_BASE}${sub}/${randomUUID()}`, token);
    expect(other.statusCode).toBe(404);
    expect(f.errorShape(other)).toEqual(f.errorShape(missing));
  });

  it('un id mal formado también da 404, no 500', async () => {
    const { token } = await f.login((await f.createSeller()).username);
    expect((await f.get(`${PROBE_BASE}/no-es-uuid`, token)).statusCode).toBe(404);
  });

  it('ADMIN entra a cualquier sucursal propia, pero no a la de otra organización', async () => {
    const token = await f.adminToken();
    expect((await f.get(`${PROBE_BASE}/${SC2.id}`, token)).statusCode).toBe(200);
    expect((await f.get(`${PROBE_BASE}/recurso/${SC2.id}`, token)).statusCode).toBe(200);
    const foreign = await f.get(`${PROBE_BASE}/${f.otherBranchId}`, token);
    const missing = await f.get(`${PROBE_BASE}/${randomUUID()}`, token);
    expect(foreign.statusCode).toBe(404);
    expect(f.errorShape(foreign)).toEqual(f.errorShape(missing));
    expect((await f.get(`${PROBE_BASE}/recurso/${f.otherBranchId}`, token)).statusCode).toBe(404);
  });

  it.each(['password-reset', 'mfa-reset'])(
    '%s de un usuario de otra organización da el mismo 404 que un id inexistente',
    async (action) => {
      const token = await f.adminToken();
      const payload = action === 'password-reset' ? { actorPassword: f.password } : {};
      const foreign = await f.request(
        'POST',
        `/api/v1/users/${f.otherUserId}/${action}`,
        token,
        payload,
      );
      const missing = await f.request(
        'POST',
        `/api/v1/users/${randomUUID()}/${action}`,
        token,
        payload,
      );
      expect(foreign.statusCode).toBe(404);
      expect(f.errorShape(foreign)).toEqual(f.errorShape(missing));
    },
  );

  it('un ADMIN sí resetea a un usuario de su organización', async () => {
    const token = await f.adminToken();
    const target = await f.createSeller();
    const res = await f.request('POST', `/api/v1/users/${target.id}/password-reset`, token, {
      actorPassword: f.password,
    });
    expect(res.statusCode).toBe(200);
  });

  it('active-branch: la sucursal de otra organización da el mismo 404 que una inexistente', async () => {
    const token = await f.adminToken();
    const url = '/api/v1/auth/active-branch';
    const foreign = await f.request('POST', url, token, { branchCode: 'OT1' });
    const missing = await f.request('POST', url, token, { branchCode: 'NO-EXISTE' });
    expect(foreign.statusCode).toBe(404);
    expect(f.errorShape(foreign)).toEqual(f.errorShape(missing));
    expect((await f.request('POST', url, token, { branchCode: SC2.code })).statusCode).toBe(200);
  });
});
