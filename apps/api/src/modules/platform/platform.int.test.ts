import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPlatformAdmin } from '../../cli/platform-admin-core.js';
import { totpNow } from '../../testing/mfa-client.js';
import {
  newPassword,
  type PlatformSession,
  type TokenBody,
  usePlatformFixture,
} from '../../testing/platform-fixture.js';

// ADR-039: varias tiendas en una instalación, con un admin de plataforma por encima.

const f = usePlatformFixture();
let boss: PlatformSession;

const audit = (action: string, organizationId: string) =>
  f.q<{ platform_admin_id: string | null; reason: string | null }>(
    'select platform_admin_id, reason from audit_event where action = $1 and organization_id = $2',
    [action, organizationId],
  );
const platformAudit = (action: string, organizationId: string) =>
  f.q<{ platform_admin_id: string; reason: string | null }>(
    `select platform_admin_id, reason from platform_audit_event
      where action = $1 and organization_id = $2`,
    [action, organizationId],
  );
const bossId = async (session: PlatformSession) => {
  const [row] = await f.q<{ id: string }>('select id from platform_admin where username = $1', [
    session.username,
  ]);
  return row!.id;
};
const reset = (username: string) =>
  createPlatformAdmin(f.db, { username, fullName: 'Dueño de la plataforma', reset: true });

describe('identidad de plataforma', () => {
  it('entra sin código de tienda, cambia la temporal, enrola el 2FA y refresca', async () => {
    boss = await f.platform();
    expect(boss.recoveryCodes).toHaveLength(10);
    const me = await f.request('GET', '/plataforma/auth/me', boss.token);
    expect(me.json()).toMatchObject({ user: { username: boss.username }, scope: 'full' });
    expect((await f.request('GET', '/plataforma/tiendas')).statusCode).toBe(401);
    const refreshed = await f.refresh(boss.cookie);
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    expect(refreshed.json()).toMatchObject({ kind: 'platform' });
    // Reutilizar el refresh ya rotado revoca la sesión.
    expect((await f.refresh(boss.cookie)).statusCode).toBe(401);
    expect((await f.request('GET', '/plataforma/auth/me', boss.token)).statusCode).toBe(401);
    boss = await f.platform();
  });

  it('el emisor es propio, el código de recuperación sirve una vez y no vale de paso reciente', async () => {
    const session = await f.platform();
    expect(session.otpauthUri).toContain(encodeURIComponent('SIS REP (plataforma)'));
    const [recovery] = session.recoveryCodes;
    const again = await f.login(session.username, session.password);
    expect(again).toMatchObject({ scope: 'mfa_verify', kind: 'platform' });
    expect((await f.request('GET', '/plataforma/tiendas', again.accessToken)).statusCode).toBe(403);
    const used = await f.request('POST', '/plataforma/auth/mfa/verify', again.accessToken, {
      recoveryCode: recovery!,
    });
    expect(used.statusCode, used.body).toBe(200);
    const full = used.json<TokenBody>().accessToken;
    expect((await f.request('GET', '/plataforma/tiendas', full)).statusCode).toBe(200);
    const blocked = await f.request('POST', '/plataforma/tiendas', full, {
      name: 'X',
      slug: 'sin-paso',
      admin: { username: 'jefe', fullName: 'J' },
    });
    expect(blocked.statusCode).toBe(403);
    expect(f.errorCode(blocked)).toBe('STEP_UP_REQUIRED');
    // El TOTP del paso siguiente (el actual ya se usó al enrolar) renueva el paso reciente.
    const step = await f.request('POST', '/plataforma/auth/mfa/step-up', full, {
      code: totpNow(session.secret, 1),
    });
    expect(step.statusCode, step.body).toBe(204);
    const allowed = await f.request('POST', '/plataforma/tiendas', full, {
      name: 'X',
      slug: 'con-paso',
      admin: { username: 'jefe', fullName: 'J' },
    });
    expect(allowed.statusCode, allowed.body).toBe(201);

    const reused = await f.login(session.username, session.password);
    const twice = await f.request('POST', '/plataforma/auth/mfa/verify', reused.accessToken, {
      recoveryCode: recovery!,
    });
    expect(twice.statusCode).toBe(401);
  });

  it('el reset del servidor revoca las sesiones, borra el 2FA y obliga a empezar de nuevo', async () => {
    const session = await f.platform();
    const { temporaryPassword } = await reset(session.username);
    expect((await f.request('GET', '/plataforma/auth/me', session.token)).statusCode).toBe(401);
    expect((await f.loginRaw(session.username, session.password)).statusCode).toBe(401);
    const first = await f.platformFirstLogin(session.username, temporaryPassword);
    await expect(f.enrollPlatform(first.enrollToken)).resolves.toBeDefined();
  });

  it('el 2FA solo se enrola desde la sesión que cambió la temporal', async () => {
    const session = await f.platform();
    const { temporaryPassword } = await reset(session.username);
    const first = await f.platformFirstLogin(session.username, temporaryPassword);
    const other = await f.login(session.username, first.password);
    expect(other.scope).toBe('mfa_enroll');
    const denied = await f.request('POST', '/plataforma/auth/mfa/enroll', other.accessToken);
    expect(denied.statusCode).toBe(403);
    expect(f.errorCode(denied)).toBe('ENROLL_SESSION_REQUIRED');
  });

  it('cinco códigos malos revocan la sesión a medias', async () => {
    const session = await f.platform();
    const again = await f.login(session.username, session.password);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      // Sin la espera progresiva en el camino: aquí se prueba el tope por sesión.
      await f.q('delete from login_attempt where username_attempted like $1', ['2fa:%']);
      const res = await f.request('POST', '/plataforma/auth/mfa/verify', again.accessToken, {
        code: '000000',
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401]);
    expect((await f.request('GET', '/plataforma/auth/me', again.accessToken)).statusCode).toBe(401);
  });

  it('el código del 2FA se frena tras varios fallos, como el de las tiendas', async () => {
    const session = await f.platform();
    const again = await f.login(session.username, session.password);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await f.request(
        'POST',
        '/plataforma/auth/mfa/verify',
        again.accessToken,
        { code: '000000' },
        {},
        '10.99.0.1',
      );
      statuses.push(res.statusCode);
    }
    expect(statuses).toContain(429);
  });
});

describe('createOrganization y gestión de tiendas', () => {
  it('crea la tienda lista para vender y auditada con el id de plataforma', async () => {
    const store = await f.createStore(boss.token, 'norte');
    const [org] = await f.q('select slug, status, business_type from organization where id = $1', [
      store.id,
    ]);
    expect(org).toEqual({ slug: 'norte', status: 'ACTIVE', business_type: 'AUTOPARTS' });
    const branches = await f.q('select code, is_central from branch where organization_id = $1', [
      store.id,
    ]);
    expect(branches).toEqual([{ code: 'CEN', is_central: true }]);
    const roles = await f.q<{ name: string }>(
      `select distinct r.name from role r join role_permission p on p.role_id = r.id
        where r.organization_id = $1 order by r.name`,
      [store.id],
    );
    expect(roles.map((r) => r.name)).toEqual([
      'Admin',
      'Almacenista',
      'Clientes',
      'Consulta de catálogo',
      'Vendedor',
    ]);
    const [admin] = await f.q<{ n: number; all: number }>(
      `select count(*)::int as n, (select count(*)::int from permission) as all
         from role r join role_permission p on p.role_id = r.id
        where r.organization_id = $1 and r.system_key = 'ADMIN'`,
      [store.id],
    );
    expect(admin!.n).toBe(admin!.all);
    const [margin] = await f.q(
      "select min_margin from margin_policy where organization_id = $1 and level = 'GLOBAL'",
      [store.id],
    );
    expect(margin).toEqual({ min_margin: '0.2000' });
    const created = await audit('organization.created', store.id);
    expect(created).toHaveLength(1);
    expect(created[0]!.platform_admin_id).toBe(await bossId(boss));
    expect(await platformAudit('organization.created', store.id)).toHaveLength(1);
  });

  it('rechaza un código de tienda repetido sin dejar nada a medias', async () => {
    const before = await f.q('select count(*)::int as n from organization');
    const res = await f.request('POST', '/plataforma/tiendas', boss.token, {
      name: 'Otra',
      slug: 'norte',
      admin: { username: 'jefe', fullName: 'J' },
    });
    expect(res.statusCode).toBe(409);
    expect(f.errorCode(res)).toBe('SLUG_TAKEN');
    expect(await f.q('select count(*)::int as n from organization')).toEqual(before);
  });

  it('el mismo usuario existe en dos tiendas, entra con su código y el emisor TOTP las distingue', async () => {
    const a = await f.createStore(boss.token, 'alfa');
    const b = await f.createStore(boss.token, 'beta');
    const adminA = await f.storeAdmin(a);
    const adminB = await f.storeAdmin(b);
    expect(adminA.otpauthUri).toContain(encodeURIComponent('SIS REP (alfa)'));
    expect(adminB.otpauthUri).toContain(encodeURIComponent('SIS REP (beta)'));
    const meA = await f.request('GET', '/auth/me', adminA.token);
    expect(meA.json()).toMatchObject({ organizationId: a.id });
    // La contraseña de A no sirve con el código de B, y la respuesta es la genérica. Con varias
    // tiendas y sin código: el mismo 401, exista o no el usuario.
    for (const res of [
      await f.loginRaw('jefe', adminA.password, b.slug),
      await f.loginRaw('jefe', adminA.password),
      await f.loginRaw('nadie', adminA.password),
      await f.loginRaw('jefe', adminA.password, 'no-existe'),
    ]) {
      expect(res.statusCode).toBe(401);
      expect(f.errorCode(res)).toBe('LOGIN_FAILED');
    }
  });

  it('un token de tienda no vale en la plataforma ni al revés', async () => {
    const store = await f.createStore(boss.token, 'tokens');
    const admin = await f.storeAdmin(store);
    for (const url of ['/tiendas', '/auditoria', '/sistema/estado', '/auth/me']) {
      const res = await f.request('GET', `/plataforma${url}`, admin.token);
      expect(res.statusCode, url).toBe(401);
    }
    for (const url of ['/auth/me', '/users', '/auditoria', '/catalog/search?q=aa']) {
      const res = await f.request('GET', url, boss.token);
      expect(res.statusCode, url).toBe(401);
    }
    // El estado del sistema ya no es de la tienda.
    expect((await f.request('GET', '/sistema/estado', admin.token)).statusCode).toBe(404);
    const status = await f.request('GET', '/plataforma/sistema/estado', boss.token);
    expect(status.statusCode, status.body).toBe(200);
  });

  it('edita nombre, código y tipo de negocio', async () => {
    const store = await f.createStore(boss.token, 'editar');
    const res = await f.request('PATCH', `/plataforma/tiendas/${store.id}`, boss.token, {
      name: 'Nombre nuevo',
      slug: 'editada',
      businessType: 'HARDWARE',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      name: 'Nombre nuevo',
      slug: 'editada',
      businessType: 'HARDWARE',
    });
    const list = await f.request('GET', '/plataforma/tiendas', boss.token);
    expect(list.json<{ items: unknown[] }>().items).toContainEqual(
      expect.objectContaining({ id: store.id, branchCount: 1, userCount: 1 }),
    );
    const missing = await f.request('PATCH', `/plataforma/tiendas/${randomUUID()}`, boss.token, {
      name: 'x',
    });
    expect(missing.statusCode).toBe(404);
  });

  it('una tienda suspendida no inicia sesión, no refresca ni opera; reactivada vuelve', async () => {
    const store = await f.createStore(boss.token, 'morosa');
    const admin = await f.storeAdmin(store);
    expect((await f.request('GET', '/users', admin.token)).statusCode).toBe(200);
    const suspended = await f.request(
      'POST',
      `/plataforma/tiendas/${store.id}/suspend`,
      boss.token,
      { reason: 'No pagó el alquiler' },
    );
    expect(suspended.statusCode, suspended.body).toBe(200);
    expect(suspended.json()).toMatchObject({ status: 'SUSPENDED' });
    expect((await f.request('GET', '/users', admin.token)).statusCode).toBe(401);
    expect((await f.refresh(admin.cookie)).statusCode).toBe(401);
    // El guard lo exige aunque la sesión no se hubiera revocado.
    await f.q(
      `update auth_session set revoked_at = null where user_id in
        (select id from app_user where organization_id = $1)`,
      [store.id],
    );
    expect((await f.request('GET', '/users', admin.token)).statusCode).toBe(401);
    expect((await f.refresh(admin.cookie)).statusCode).toBe(401);
    const login = await f.loginRaw('jefe', admin.password, store.slug);
    expect(login.statusCode).toBe(401);
    expect(f.errorCode(login)).toBe('LOGIN_FAILED');
    const support = await f.request('POST', `/plataforma/tiendas/${store.id}/soporte`, boss.token, {
      reason: 'Revisar la caja',
    });
    expect(support.statusCode).toBe(409);
    expect(f.errorCode(support)).toBe('ORGANIZATION_SUSPENDED');

    const back = await f.request('POST', `/plataforma/tiendas/${store.id}/reactivate`, boss.token, {
      reason: 'Pagó',
    });
    expect(back.json()).toMatchObject({ status: 'ACTIVE' });
    expect((await f.loginRaw('jefe', admin.password, store.slug)).statusCode).toBe(200);
    expect(await audit('organization.suspended', store.id)).toHaveLength(1);
    expect((await platformAudit('organization.suspended', store.id))[0]!.reason).toBe(
      'No pagó el alquiler',
    );
  });

  it('sucursales: crea, edita y solo desactiva cuando es seguro', async () => {
    const store = await f.createStore(boss.token, 'ramas');
    const base = `/plataforma/tiendas/${store.id}/sucursales`;
    const created = await f.request('POST', base, boss.token, { code: 'NOR', name: 'Norte' });
    expect(created.statusCode, created.body).toBe(201);
    const north = created.json<{ id: string }>().id;
    const duplicated = await f.request('POST', base, boss.token, { code: 'nor', name: 'Otra' });
    expect(f.errorCode(duplicated)).toBe('BRANCH_CODE_TAKEN');
    const renamed = await f.request('PATCH', `${base}/${north}`, boss.token, { name: 'Norte 2' });
    expect(renamed.json()).toMatchObject({ name: 'Norte 2', code: 'NOR' });

    const list = await f.request('GET', base, boss.token);
    const central = list
      .json<{ items: { id: string; isCentral: boolean }[] }>()
      .items.find((b) => b.isCentral)!;
    const deactivate = (id: string) =>
      f.request('POST', `${base}/${id}/deactivate`, boss.token, { reason: 'cierre' });
    expect(f.errorCode(await deactivate(central.id))).toBe('CENTRAL_BRANCH');

    const [admin] = await f.q<{ id: string }>(
      'select id from app_user where organization_id = $1',
      [store.id],
    );
    const [location] = await f.q<{ id: string }>(
      "insert into location (organization_id, branch_id, code) values ($1, $2, 'A-1') returning id",
      [store.id, north],
    );
    const [product] = await f.q<{ id: string }>(
      "insert into product (organization_id, name) values ($1, 'Filtro') returning id",
      [store.id],
    );
    await f.q(
      `insert into product_branch (organization_id, product_id, branch_id, location_id)
       values ($1, $2, $3, $4)`,
      [store.id, product!.id, north, location!.id],
    );
    const move = (type: string, quantity: number) =>
      f.q(
        `insert into stock_movement (organization_id, branch_id, product_id, location_id, type,
           quantity, unit_cost, reason, user_id)
         values ($1, $2, $3, $4, $5, $6, 10, 'prueba', $7)`,
        [store.id, north, product!.id, location!.id, type, quantity, admin!.id],
      );
    await move('INITIAL_STOCK', 2);
    expect(f.errorCode(await deactivate(north))).toBe('BRANCH_HAS_STOCK');
    await move('ADJUSTMENT', -2);

    await f.q(
      `insert into transfer (organization_id, origin_branch_id, destination_branch_id, requested_by)
       values ($1, $2, $3, $4)`,
      [store.id, central.id, north, admin!.id],
    );
    expect(f.errorCode(await deactivate(north))).toBe('BRANCH_HAS_OPEN_TRANSFERS');
    await f.q(
      `update transfer set status = 'CANCELLED', cancelled_at = now(), cancelled_by = $2,
         cancel_reason = 'x' where organization_id = $1`,
      [store.id, admin!.id],
    );
    const off = await deactivate(north);
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json()).toMatchObject({ active: false });
    const on = await f.request('POST', `${base}/${north}/reactivate`, boss.token, {
      reason: 'vuelve',
    });
    expect(on.json()).toMatchObject({ active: true });
    // La sucursal de otra tienda no existe para esta.
    const other = await f.createStore(boss.token, 'ajena');
    const foreign = await f.request(
      'PATCH',
      `/plataforma/tiendas/${other.id}/sucursales/${north}`,
      boss.token,
      { name: 'robada' },
    );
    expect(foreign.statusCode).toBe(404);
  });

  it('una sucursal desactivada deja de dar acceso a sus operaciones', async () => {
    const store = await f.createStore(boss.token, 'apagada');
    const admin = await f.storeAdmin(store);
    const base = `/plataforma/tiendas/${store.id}/sucursales`;
    const created = await f.request('POST', base, boss.token, { code: 'SUR', name: 'Sur' });
    const south = created.json<{ id: string }>().id;
    expect((await f.request('GET', `/stock?branchId=${south}`, admin.token)).statusCode).toBe(200);
    await f.request('POST', `${base}/${south}/deactivate`, boss.token, { reason: 'cierre' });
    expect((await f.request('GET', `/stock?branchId=${south}`, admin.token)).statusCode).toBe(404);
  });

  it('usuarios de una tienda: alta, roles, baja, reactivación y resets, todo auditado', async () => {
    const store = await f.createStore(boss.token, 'gente');
    const admin = await f.storeAdmin(store);
    const base = `/plataforma/tiendas/${store.id}/usuarios`;
    const options = await f.request('GET', `${base}/opciones`, boss.token);
    const { roles, branches } = options.json<{
      roles: { id: string; name: string; isAdminRole: boolean }[];
      branches: { id: string }[];
    }>();
    const seller = roles.find((r) => r.name === 'Vendedor')!;
    const created = await f.request('POST', base, boss.token, {
      username: 'vende',
      fullName: 'Vendedora',
      roleId: seller.id,
      branchId: branches[0]!.id,
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    const userId = created.json<{ user: { id: string } }>().user.id;
    // Un segundo administrador de tienda, que desde la tienda no se puede crear.
    const second = await f.request('POST', base, boss.token, {
      username: 'segundo',
      fullName: 'Segundo admin',
      roleId: roles.find((r) => r.isAdminRole)!.id,
    });
    expect(second.statusCode, second.body).toBe(201);

    const off = await f.request('POST', `${base}/${userId}/deactivate`, boss.token, {
      reason: 'Se fue',
    });
    expect(off.json()).toMatchObject({ status: 'DISABLED' });
    const on = await f.request('POST', `${base}/${userId}/reactivate`, boss.token);
    expect(on.statusCode, on.body).toBe(200);
    const assigned = await f.request('POST', `${base}/${userId}/roles`, boss.token, {
      roleId: roles.find((r) => r.name === 'Almacenista')!.id,
      branchId: branches[0]!.id,
      reason: 'cubre almacén',
    });
    expect(assigned.statusCode, assigned.body).toBe(200);
    const assignment = assigned
      .json<{ assignments: { id: string; roleName: string }[] }>()
      .assignments.find((a) => a.roleName === 'Almacenista')!;
    const unassigned = await f.request(
      'DELETE',
      `${base}/${userId}/roles/${assignment.id}`,
      boss.token,
      { reason: 'ya no' },
    );
    expect(unassigned.statusCode, unassigned.body).toBe(200);

    const list = await f.request('GET', base, boss.token);
    const jefe = list
      .json<{ items: { id: string; username: string }[] }>()
      .items.find((u) => u.username === 'jefe')!;
    const passwordReset = await f.request('POST', `${base}/${jefe.id}/password-reset`, boss.token);
    expect(passwordReset.statusCode, passwordReset.body).toBe(200);
    expect(passwordReset.headers['cache-control']).toBe('no-store');
    expect((await f.request('GET', '/users', admin.token)).statusCode).toBe(401);
    const mfa = await f.request('POST', `${base}/${jefe.id}/mfa-reset`, boss.token);
    expect(mfa.statusCode, mfa.body).toBe(204);
    const [left] = await f.q('select count(*)::int as n from user_mfa where user_id = $1', [
      jefe.id,
    ]);
    expect(left).toEqual({ n: 0 });
    const relogin = await f.login(
      'jefe',
      passwordReset.json<{ temporaryPassword: string }>().temporaryPassword,
      store.slug,
    );
    expect(relogin.scope).toBe('password_change');

    // Un usuario de otra tienda no se toca desde esta.
    const other = await f.createStore(boss.token, 'vecina');
    const otherBase = `/plataforma/tiendas/${other.id}/usuarios/${userId}`;
    for (const [path, payload] of [
      ['deactivate', { reason: 'robo' }],
      ['password-reset', undefined],
      ['mfa-reset', undefined],
    ] as const) {
      const foreign = await f.request('POST', `${otherBase}/${path}`, boss.token, payload);
      expect(foreign.statusCode, path).toBe(404);
    }

    const id = await bossId(boss);
    for (const action of ['user.created', 'user.deactivated', 'auth.password_reset', 'mfa.reset']) {
      const rows = await audit(action, store.id);
      expect(rows.length, action).toBeGreaterThan(0);
      expect(
        rows.every((r) => r.platform_admin_id === id),
        action,
      ).toBe(true);
    }
    expect(await platformAudit('mfa.reset', store.id)).toHaveLength(1);
  });

  it('la auditoría de plataforma dice quién, qué y sobre qué tienda, sin secretos', async () => {
    const store = await f.createStore(boss.token, 'auditada');
    const res = await f.request(
      'GET',
      `/plataforma/auditoria?organizationId=${store.id}&limit=50`,
      boss.token,
    );
    expect(res.statusCode, res.body).toBe(200);
    const { items } = res.json<{
      items: { action: string; admin: { username: string }; store: { slug: string } }[];
    }>();
    expect(items.map((i) => i.action)).toContain('organization.created');
    expect(items.every((i) => i.store.slug === 'auditada')).toBe(true);
    expect(items[0]!.admin.username).toBe(boss.username);
    expect(res.body).not.toContain(store.temporaryPassword);
    expect(res.body).not.toMatch(/argon2|passwordHash/);
    const page = await f.request('GET', '/plataforma/auditoria?limit=2', boss.token);
    const first = page.json<{ items: { id: string }[]; nextCursor: string }>();
    const next = await f.request(
      'GET',
      `/plataforma/auditoria?limit=2&cursor=${first.nextCursor}`,
      boss.token,
    );
    expect(next.json<{ items: { id: string }[] }>().items[0]!.id).not.toBe(first.items[0]!.id);
  });
});

describe('entrar como soporte', () => {
  it('exige motivo, da permisos de ADMIN por poco tiempo y deja todo con el id real', async () => {
    const store = await f.createStore(boss.token, 'soportada');
    const admin = await f.storeAdmin(store);
    const url = `/plataforma/tiendas/${store.id}/soporte`;
    expect((await f.request('POST', url, boss.token, { reason: '  ' })).statusCode).toBe(422);
    const res = await f.request('POST', url, boss.token, { reason: 'No ve sus ventas' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json<TokenBody & { expiresIn: number; store: { id: string } }>();
    expect(body).toMatchObject({ kind: 'store', scope: 'full', store: { id: store.id } });
    expect(body.expiresIn).toBeLessThanOrEqual(1800);
    // Sin cookie de refresh: no pisa la sesión de plataforma.
    expect(res.cookies).toEqual([]);
    const support = body.accessToken;

    const me = await f.request('GET', '/auth/me', support);
    expect(me.json()).toMatchObject({ organizationId: store.id });
    expect(me.json<{ permissions: string[] }>().permissions).toContain('usuario.gestionar');
    const brand = await f.request('POST', '/marcas', support, { name: 'Marca de soporte' });
    expect(brand.statusCode, brand.body).toBe(201);
    const id = await bossId(boss);
    expect((await audit('brand.created', store.id))[0]!.platform_admin_id).toBe(id);
    expect((await platformAudit('brand.created', store.id))[0]!.platform_admin_id).toBe(id);
    expect((await audit('support.session_started', store.id))[0]).toMatchObject({
      platform_admin_id: id,
      reason: 'No ve sus ventas',
    });
    expect((await platformAudit('support.session_started', store.id))[0]).toMatchObject({
      platform_admin_id: id,
      reason: 'No ve sus ventas',
    });
    expect((await platformAudit('support.request', store.id)).length).toBeGreaterThan(0);

    // Las rutas de cuenta propia no son del soporte.
    for (const [path, payload] of [
      ['/auth/password', { currentPassword: 'x', newPassword: newPassword() }],
      ['/auth/mfa/enroll', undefined],
      ['/auth/logout-all', undefined],
      ['/auth/reauth', { currentPassword: 'x' }],
    ] as const) {
      const blocked = await f.request('POST', path, support, payload);
      expect(blocked.statusCode, path).toBe(403);
      expect(f.errorCode(blocked), path).toBe('SUPPORT_NOT_ALLOWED');
    }

    // La tienda no lo ve, no lo edita ni lo borra, y no cuenta como administrador.
    const [user] = await f.q<{ id: string; username: string }>(
      'select id, username from app_user where organization_id = $1 and is_support',
      [store.id],
    );
    const users = await f.request('GET', '/users', admin.token);
    expect(users.body).not.toContain(user!.id);
    const roles = await f.request('GET', '/roles', admin.token);
    expect(
      roles
        .json<{ roles: { isAdminRole: boolean; userCount: number }[] }>()
        .roles.find((r) => r.isAdminRole)!.userCount,
    ).toBe(1);
    const options = await f.request('GET', '/users/options', admin.token);
    const roleId = options
      .json<{ roles: { id: string; isAdminRole: boolean }[] }>()
      .roles.find((r) => !r.isAdminRole)!.id;
    for (const [method, path, payload] of [
      ['POST', `/users/${user!.id}/deactivate`, { reason: 'fuera' }],
      ['POST', `/users/${user!.id}/reactivate`, undefined],
      ['POST', `/users/${user!.id}/mfa-reset`, undefined],
      ['POST', `/users/${user!.id}/password-reset`, { actorPassword: admin.password }],
      ['POST', `/users/${user!.id}/roles`, { roleId, reason: 'cambiar' }],
    ] as const) {
      const denied = await f.request(method, path, admin.token, payload);
      expect(denied.statusCode, path).toBe(404);
    }
    // Y no inicia sesión con contraseña, ni con una puesta a la fuerza.
    expect((await f.loginRaw(user!.username, newPassword(), store.slug)).statusCode).toBe(401);
    await f.q(
      `update app_user set password_hash =
         (select password_hash from app_user where organization_id = $1 and username = 'jefe')
       where id = $2`,
      [store.id, user!.id],
    );
    expect((await f.loginRaw(user!.username, admin.password, store.slug)).statusCode).toBe(401);

    // Cerrar la sesión de soporte la termina.
    const closed = await f.request('POST', '/auth/logout', support);
    expect(closed.statusCode).toBe(204);
    // La cookie del navegador es la de la plataforma: salir del soporte no la borra.
    expect(closed.cookies).toEqual([]);
    expect((await f.request('GET', '/auth/me', support)).statusCode).toBe(401);
    // La segunda vez reutiliza el mismo usuario de soporte.
    expect((await f.request('POST', url, boss.token, { reason: 'otra vez' })).statusCode).toBe(200);
    const [n] = await f.q(
      'select count(*)::int as n from app_user where organization_id = $1 and is_support',
      [store.id],
    );
    expect(n).toEqual({ n: 1 });
  });

  it('la sesión de soporte muere si el admin de plataforma se desactiva', async () => {
    const other = await f.platform();
    const store = await f.createStore(other.token, 'cortada');
    const res = await f.request('POST', `/plataforma/tiendas/${store.id}/soporte`, other.token, {
      reason: 'prueba',
    });
    const support = res.json<TokenBody>().accessToken;
    expect((await f.request('GET', '/auth/me', support)).statusCode).toBe(200);
    await f.q("update platform_admin set status = 'DISABLED' where username = $1", [
      other.username,
    ]);
    expect((await f.request('GET', '/auth/me', support)).statusCode).toBe(401);
    expect((await f.request('GET', '/plataforma/tiendas', other.token)).statusCode).toBe(401);
  });
});
