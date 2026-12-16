import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { type PlatformSession, usePlatformFixture } from '../../testing/platform-fixture.js';

// Casos límite de la gestión de tiendas y sucursales (huecos que mostró la mutación).

describe('plataforma: casos límite de tiendas y sucursales', () => {
  const f = usePlatformFixture();
  let boss: PlatformSession;
  beforeAll(async () => {
    boss = await f.platform();
  });

  const stores = '/plataforma/tiendas';
  const post = (url: string, payload: Record<string, unknown> = { reason: 'prueba' }) =>
    f.request('POST', url, boss.token, payload);
  const patch = (url: string, payload: Record<string, unknown>) =>
    f.request('PATCH', url, boss.token, payload);

  it('una tienda inexistente es 404', async () => {
    const missing = `${stores}/${randomUUID()}`;
    expect((await patch(missing, { name: 'Nada' })).statusCode).toBe(404);
    expect((await post(`${missing}/suspend`)).statusCode).toBe(404);
    expect((await f.request('GET', `${missing}/sucursales`, boss.token)).statusCode).toBe(404);
  });

  it('el código de tienda cambia, pero no a uno ocupado', async () => {
    const one = await f.createStore(boss.token, 'uno');
    await f.createStore(boss.token, 'dos');
    const taken = await patch(`${stores}/${one.id}`, { slug: 'dos' });
    expect(taken.statusCode).toBe(409);
    expect(f.errorCode(taken)).toBe('SLUG_TAKEN');
    const same = await patch(`${stores}/${one.id}`, { slug: 'uno', name: 'Uno' });
    expect(same.statusCode, same.body).toBe(200);
    const moved = await patch(`${stores}/${one.id}`, { slug: 'tres' });
    expect(moved.json()).toMatchObject({ slug: 'tres' });
  });

  it('suspender dos veces es 409 y las sesiones abiertas no resucitan al reactivar', async () => {
    const store = await f.createStore(boss.token, 'dormida');
    const admin = await f.storeAdmin(store);
    expect((await f.request('GET', '/stock', admin.token)).statusCode).not.toBe(401);
    expect((await post(`${stores}/${store.id}/suspend`)).statusCode).toBe(200);
    const again = await post(`${stores}/${store.id}/suspend`);
    expect(f.errorCode(again)).toBe('ORGANIZATION_STATUS_UNCHANGED');
    expect((await post(`${stores}/${store.id}/reactivate`)).statusCode).toBe(200);
    expect((await f.request('GET', '/stock', admin.token)).statusCode).toBe(401);
  });

  it('el código de una sucursal se edita; desactivar suelta las sesiones y repetirlo es 409', async () => {
    const store = await f.createStore(boss.token, 'ramal');
    const admin = await f.storeAdmin(store);
    const base = `${stores}/${store.id}/sucursales`;
    const id = (await post(base, { code: 'NOR', name: 'Norte' })).json<{ id: string }>().id;
    expect((await patch(`${base}/${id}`, { code: 'NTE' })).json()).toMatchObject({ code: 'NTE' });
    const active = await f.request('POST', '/auth/active-branch', admin.token, {
      branchCode: 'NTE',
    });
    expect(active.statusCode, active.body).toBe(200);
    const sessions = () => f.q('select id from auth_session where active_branch_id = $1', [id]);
    expect(await sessions()).toHaveLength(1);
    expect((await post(`${base}/${id}/deactivate`)).statusCode).toBe(200);
    expect(await sessions()).toHaveLength(0);
    const twice = await post(`${base}/${id}/deactivate`);
    expect(f.errorCode(twice)).toBe('BRANCH_STATUS_UNCHANGED');
  });
});
