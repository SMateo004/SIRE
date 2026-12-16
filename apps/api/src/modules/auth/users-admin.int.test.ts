// Gestión de usuarios y roles desde la interfaz (OLEADA 3) contra la API real y PostgreSQL: alta con
// contraseña temporal una sola vez, desactivar y reactivar, roles por sucursal, matriz de permisos con
// el rol ADMIN bloqueado, reglas del último ADMIN y de uno mismo, paso reciente y auditoría limpia.
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { SC1, SC2, useIdorFixture } from '../../testing/idor-fixture.js';
import { waitUntilBlocked } from '../../testing/lock-race.js';
import { UsersAdminService } from './internal/users-admin.service.js';

const ORG = DEV_SEED.organization.id;

interface Assignment {
  id: string;
  roleId: string;
  roleName: string;
  isAdminRole: boolean;
  branchId: string | null;
}
interface UserRow {
  id: string;
  username: string;
  status: string;
  isAdmin: boolean;
  isSelf: boolean;
  assignments: Assignment[];
  can: { deactivate: boolean; reactivate: boolean; resetPassword: boolean; resetMfa: boolean };
}
interface Created {
  user: UserRow;
  temporaryPassword: string;
  expiresAt: string;
}
interface Options {
  roles: { id: string; name: string; scope: 'ORGANIZATION' | 'BRANCH'; isAdminRole: boolean }[];
  branches: { id: string; code: string }[];
}
interface Matrix {
  roles: {
    id: string;
    name: string;
    scope: string;
    isAdminRole: boolean;
    locked: boolean;
    userCount: number;
    permissions: string[];
  }[];
  permissions: { key: string; scope: string }[];
}

describe('usuarios y roles desde la interfaz', () => {
  const f = useIdorFixture();
  let admin: string;
  let admin2: string;
  let roles: Options['roles'];
  const role = (name: string) => roles.find((r) => r.name === name)!;
  const code = (res: { json: <T>() => T }) => res.json<{ error: { code: string } }>().error.code;
  const url = (path = '') => `/api/v1/users${path}`;
  const users = async (token = admin) =>
    (await f.get(url(), token)).json<{ items: UserRow[] }>().items;
  const create = (body: Record<string, unknown>, token = admin) =>
    f.request('POST', url(), token, body);
  // Devuelve a ADMIN activos (y con sus sesiones vivas) a los que una prueba desactivó.
  const restore = async (...ids: string[]) => {
    await f.q(
      `update app_user set status = 'ACTIVE', password_expires_at = null where id = any($1::uuid[])`,
      [ids],
    );
    await f.q(
      `update auth_session set revoked_at = null, revoked_reason = null where user_id = any($1::uuid[])`,
      [ids],
    );
  };
  const newName = (() => {
    let n = 0;
    return () => `nuevo${++n}x`;
  })();

  it('prepara dos administradores y las opciones', async () => {
    admin = await f.adminToken();
    admin2 = await f.adminToken();
    const res = await f.get(url('/options'), admin);
    expect(res.statusCode).toBe(200);
    const options = res.json<Options>();
    roles = options.roles;
    expect(roles.find((r) => r.isAdminRole)).toBeTruthy();
    expect(options.branches.map((b) => b.id)).toEqual(expect.arrayContaining([SC1.id, SC2.id]));
  });

  describe('quién entra', () => {
    it('sin usuario.gestionar, 403; con él pero sin ser ADMIN, también 403', async () => {
      const seller = (await f.login((await f.createSeller()).username)).token;
      expect((await f.get(url(), seller)).statusCode).toBe(403);
      expect((await f.get(url('/options'), seller)).statusCode).toBe(403);
      expect((await f.get('/api/v1/roles', seller)).statusCode).toBe(403);
      const [manager] = await f.q<{ id: string }>(
        "insert into role (organization_id, name, scope) values ($1, 'Gestor sin ADMIN', 'ORGANIZATION') returning id",
        [ORG],
      );
      for (const key of ['usuario.gestionar', 'rol.gestionar']) {
        await f.q('insert into role_permission (role_id, permission_key) values ($1, $2)', [
          manager!.id,
          key,
        ]);
      }
      const token = (await f.login((await f.createUser(manager!.id, null)).username)).token;
      expect((await f.get(url(), token)).statusCode).toBe(403);
      expect((await f.get('/api/v1/roles', token)).statusCode).toBe(403);
      const attempt = await create(
        { username: 'colado', fullName: 'Colado', roleId: role('Vendedor').id, branchId: SC1.id },
        token,
      );
      expect(attempt.statusCode).toBe(403);
      expect((await f.q("select 1 from app_user where username = 'colado'")).length).toBe(0);
    });

    it('sin paso reciente no se cambia nada (STEP_UP_REQUIRED) y no queda rastro', async () => {
      const stale = await f.adminToken();
      const staleId = (await users(stale)).find((u) => u.isSelf)!.id;
      await f.q('update auth_session set mfa_verified_at = null where user_id = $1', [staleId]);
      const body = {
        username: 'sinpaso',
        fullName: 'Sin paso',
        roleId: role('Vendedor').id,
        branchId: SC1.id,
      };
      const res = await create(body, stale);
      expect([res.statusCode, code(res)]).toEqual([403, 'STEP_UP_REQUIRED']);
      expect((await f.q("select 1 from app_user where username = 'sinpaso'")).length).toBe(0);
      // Leer no pide el paso reciente.
      expect((await f.get(url(), stale)).statusCode).toBe(200);
      // Las demás acciones, tampoco.
      const [seller] = await users();
      const dis = await f.request('POST', url(`/${seller!.id}/deactivate`), stale, {
        reason: 'prueba',
      });
      expect([dis.statusCode, code(dis)]).toEqual([403, 'STEP_UP_REQUIRED']);
      const roles = await f.request(
        'PUT',
        `/api/v1/roles/${role('Vendedor').id}/permissions`,
        stale,
        {
          permissions: [],
          reason: 'prueba',
        },
      );
      expect([roles.statusCode, code(roles)]).toEqual([403, 'STEP_UP_REQUIRED']);
    });
  });

  describe('alta', () => {
    let seller: Created;
    const name = newName();

    it('crea un vendedor de sucursal con su contraseña temporal una sola vez y sin guardarla', async () => {
      const res = await create({
        username: name,
        fullName: 'Rosa Quispe',
        roleId: role('Vendedor').id,
        branchId: SC1.id,
      });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      seller = res.json<Created>();
      expect(seller.temporaryPassword.length).toBeGreaterThanOrEqual(12);
      expect(seller.user).toMatchObject({ username: name, status: 'PENDING_PASSWORD_CHANGE' });
      // El Vendedor lleva sus roles de organización de acompañamiento, como en create-user.
      expect(seller.user.assignments.map((a) => a.roleName).sort()).toEqual([
        'Clientes',
        'Consulta de catálogo',
        'Vendedor',
      ]);
      // La temporal no se vuelve a mostrar: ni en la lista ni en la base en claro ni en la auditoría.
      expect(JSON.stringify(await users())).not.toContain(seller.temporaryPassword);
      const stored = await f.q<{ password_hash: string }>(
        'select password_hash from app_user where username = $1',
        [name],
      );
      expect(stored[0]!.password_hash).not.toContain(seller.temporaryPassword);
      const audit = await f.q<{ action: string }>(
        'select action, before, after, reason from audit_event where entity_id = $1 order by occurred_at',
        [seller.user.id],
      );
      expect(audit.map((a) => a.action)).toEqual([
        'user.created',
        'role.assigned',
        'role.assigned',
        'role.assigned',
      ]);
      expect(JSON.stringify(audit)).not.toContain(seller.temporaryPassword);
      expect(JSON.stringify(audit)).not.toMatch(/passwordHash|password_hash|"password"|argon/i);
    });

    it('entra con la temporal y solo puede cambiarla', async () => {
      const login = await f.login(name, seller.temporaryPassword);
      expect(login.scope).toBe('password_change');
    });

    it('rechaza ADMIN por la pantalla, usuario repetido y sucursal mal puesta', async () => {
      const adminRole = roles.find((r) => r.isAdminRole)!;
      const asAdmin = await create({
        username: newName(),
        fullName: 'Otro admin',
        roleId: adminRole.id,
      });
      expect([asAdmin.statusCode, code(asAdmin)]).toEqual([409, 'ADMIN_ROLE_CONSOLE_ONLY']);
      const dup = await create({
        username: name.toUpperCase(),
        fullName: 'Repetido',
        roleId: role('Vendedor').id,
        branchId: SC1.id,
      });
      expect([dup.statusCode, code(dup)]).toEqual([409, 'USERNAME_TAKEN']);
      const noBranch = await create({
        username: newName(),
        fullName: 'X',
        roleId: role('Vendedor').id,
      });
      expect([noBranch.statusCode, code(noBranch)]).toEqual([422, 'BRANCH_REQUIRED']);
      const orgWithBranch = await create({
        username: newName(),
        fullName: 'X',
        roleId: role('Clientes').id,
        branchId: SC1.id,
      });
      expect([orgWithBranch.statusCode, code(orgWithBranch)]).toEqual([422, 'BRANCH_NOT_ALLOWED']);
      const strange = await create({
        username: 'a b',
        fullName: 'X',
        roleId: role('Vendedor').id,
        branchId: SC1.id,
      });
      expect(strange.statusCode).toBe(422);
      const foreign = await create({
        username: newName(),
        fullName: 'X',
        roleId: role('Vendedor').id,
        branchId: f.otherBranchId,
      });
      expect([foreign.statusCode, code(foreign)]).toEqual([422, 'BRANCH_NOT_FOUND']);
    });

    it('un rol de otra organización no existe para este admin', async () => {
      const [alien] = await f.q<{ id: string }>(
        "insert into role (organization_id, name, scope) values ($1, 'Rol ajeno', 'ORGANIZATION') returning id",
        [f.otherOrgId],
      );
      const res = await create({ username: newName(), fullName: 'X', roleId: alien!.id });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('desactivar y reactivar', () => {
    const name = newName();
    let target: UserRow;
    let tempLogin: string;

    it('desactivar pide motivo, cierra sus sesiones y no lo deja entrar', async () => {
      const created = (
        await create({
          username: name,
          fullName: 'Pedro Mamani',
          roleId: role('Almacenista').id,
          branchId: SC2.id,
        })
      ).json<Created>();
      tempLogin = created.temporaryPassword;
      target = created.user;
      // Entra una vez, para tener una sesión abierta.
      expect((await f.login(name, tempLogin)).scope).toBe('password_change');
      const noReason = await f.request('POST', url(`/${target.id}/deactivate`), admin, {});
      expect(noReason.statusCode).toBe(422);
      const res = await f.request('POST', url(`/${target.id}/deactivate`), admin, {
        reason: 'Dejó de trabajar en la tienda',
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<UserRow>().status).toBe('DISABLED');
      const open = await f.q<{ n: string }>(
        `select count(*)::text as n from auth_session where user_id = $1 and revoked_at is null`,
        [target.id],
      );
      expect(open[0]!.n).toBe('0');
      const denied = await f.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: f.nextIp(),
        payload: { username: name, password: tempLogin, organization: DEV_SEED.organization.slug },
      });
      expect(denied.statusCode).toBe(401);
      const again = await f.request('POST', url(`/${target.id}/deactivate`), admin, {
        reason: 'otra vez',
      });
      expect([again.statusCode, code(again)]).toEqual([409, 'USER_ALREADY_DISABLED']);
    });

    it('reactivar da una temporal nueva (una sola vez), y la anterior ya no sirve', async () => {
      const res = await f.request('POST', url(`/${target.id}/reactivate`), admin);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.json<Created>();
      expect(body.user.status).toBe('PENDING_PASSWORD_CHANGE');
      expect(body.temporaryPassword).not.toBe(tempLogin);
      expect((await f.login(name, body.temporaryPassword)).scope).toBe('password_change');
      const notDisabled = await f.request('POST', url(`/${target.id}/reactivate`), admin);
      expect([notDisabled.statusCode, code(notDisabled)]).toEqual([409, 'USER_NOT_DISABLED']);
      const audit = await f.q<{ action: string }>(
        `select action from audit_event where entity_id = $1 and action like 'user.%' order by occurred_at`,
        [target.id],
      );
      expect(audit.map((a) => a.action)).toEqual([
        'user.created',
        'user.deactivated',
        'user.reactivated',
      ]);
      expect(
        JSON.stringify(await f.q('select * from audit_event where entity_id = $1', [target.id])),
      ).not.toContain(body.temporaryPassword);
    });

    it('un usuario de otra organización no se toca: 404', async () => {
      const res = await f.request('POST', url(`/${f.otherUserId}/deactivate`), admin, {
        reason: 'prueba',
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('reglas del ADMIN y de uno mismo', () => {
    it('no se desactiva a uno mismo ni se le quita su propio ADMIN', async () => {
      const me = (await users()).find((u) => u.isSelf)!;
      expect(me.can.deactivate).toBe(false);
      const dis = await f.request('POST', url(`/${me.id}/deactivate`), admin, {
        reason: 'por error',
      });
      expect([dis.statusCode, code(dis)]).toEqual([409, 'CANNOT_DEACTIVATE_SELF']);
      const own = me.assignments.find((a) => a.isAdminRole)!;
      const res = await f.request('DELETE', url(`/${me.id}/roles/${own.id}`), admin, {
        reason: 'por error',
      });
      expect([res.statusCode, code(res)]).toEqual([409, 'CANNOT_DEGRADE_SELF']);
      expect((await users()).find((u) => u.isSelf)!.isAdmin).toBe(true);
    });

    it('el último ADMIN que puede entrar no se desactiva ni se degrada, aunque lo pida otro ADMIN', async () => {
      const me = (await users()).find((u) => u.isSelf)!;
      // Los demás ADMIN quedan inactivos salvo yo y el que va a pedir la baja: el actor es ADMIN,
      // así que el último "que puede entrar" tiene que ser un ADMIN pendiente con temporal vencida.
      const other = (await users(admin2)).find((u) => u.isSelf)!;
      await f.q(
        `update app_user set status = 'DISABLED'
         where organization_id = $1 and id not in ($2, $3)
           and id in (select a.user_id from user_role_assignment a join role r on r.id = a.role_id
                      where r.system_key = 'ADMIN')`,
        [ORG, me.id, other.id],
      );
      // 'other' pasa a no poder entrar (temporal vencida): yo soy el único que cuenta.
      await f.q(
        `update app_user set status = 'PENDING_PASSWORD_CHANGE', password_expires_at = now() - interval '1 hour'
         where id = $1`,
        [other.id],
      );
      const adminAssignment = other.assignments.find((a) => a.isAdminRole)!;
      // El actor (admin2) tiene la sesión viva y el paso reciente: actúa sobre mí, el último.
      const dis = await f.request('POST', url(`/${me.id}/deactivate`), admin2, {
        reason: 'prueba de último',
      });
      expect([dis.statusCode, code(dis)]).toEqual([409, 'LAST_ADMIN']);
      const strip = await f.request(
        'DELETE',
        url(`/${me.id}/roles/${me.assignments.find((a) => a.isAdminRole)!.id}`),
        admin2,
        { reason: 'por error' },
      );
      expect([strip.statusCode, code(strip)]).toEqual([409, 'LAST_ADMIN']);
      // Nada cambió.
      const after = (await users()).find((u) => u.isSelf)!;
      expect(after.status).toBe('ACTIVE');
      expect(after.isAdmin).toBe(true);
      expect(adminAssignment).toBeTruthy();
      // La lista ya avisa que no se puede.
      expect(after.can.deactivate).toBe(false);
      // Se restablece el segundo ADMIN para lo que sigue.
      await restore(me.id, other.id);
    });

    it('dos ADMIN que se desactivan a la vez: uno pasa y el otro encuentra que ya no queda ninguno', async () => {
      const me = (await users()).find((u) => u.isSelf)!;
      const other = (await users(admin2)).find((u) => u.isSelf)!;
      const results = await Promise.all([
        f.request('POST', url(`/${other.id}/deactivate`), admin, {
          reason: 'se desactivan a la vez',
        }),
        f.request('POST', url(`/${me.id}/deactivate`), admin2, {
          reason: 'se desactivan a la vez',
        }),
      ]);
      // El perdedor se entera de dos maneras según el instante: su sesión ya revocada (401) o el
      // aviso de que no queda otro ADMIN (409). Lo que importa: uno solo quedó desactivado.
      const codes = results.map((r) => r.statusCode).sort();
      expect(codes[0]).toBe(200);
      expect([401, 409]).toContain(codes[1]);
      const states = await f.q<{ status: string }>(
        'select status from app_user where id in ($1, $2)',
        [me.id, other.id],
      );
      expect(states.filter((s) => s.status === 'DISABLED')).toHaveLength(1);
      await restore(me.id, other.id);
    });

    it('el turno de los ADMIN es un cerrojo propio: quien lo tiene hace esperar a la baja de otro ADMIN', async () => {
      const me = (await users()).find((u) => u.isSelf)!;
      const other = (await users(admin2)).find((u) => u.isSelf)!;
      const holder = await f.connect();
      try {
        await holder.query('begin');
        await holder.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
          UsersAdminService.adminLockKey(ORG),
        ]);
        const pending = f.request('POST', url(`/${other.id}/deactivate`), admin, {
          reason: 'espera el turno',
        });
        await waitUntilBlocked(
          { pool: { query: (q: string) => holder.query(q) } } as never,
          pending,
        );
        await holder.query('commit');
        expect((await pending).statusCode).toBe(200);
      } finally {
        holder.release();
      }
      await restore(me.id, other.id);
    });
  });

  describe('roles de un usuario', () => {
    const name = newName();
    let target: UserRow;

    it('asigna un rol de sucursal en otra sucursal y lo quita; ADMIN solo por consola', async () => {
      target = (
        await create({
          username: name,
          fullName: 'Luis Rojas',
          roleId: role('Almacenista').id,
          branchId: SC1.id,
        })
      ).json<Created>().user;
      const before = (
        await f.q<{ v: number }>('select perm_version as v from app_user where id = $1', [
          target.id,
        ])
      )[0]!.v;
      const res = await f.request('POST', url(`/${target.id}/roles`), admin, {
        roleId: role('Vendedor').id,
        branchId: SC2.id,
        reason: 'Cubre el turno en la otra sucursal',
      });
      expect(res.statusCode, res.body).toBe(200);
      const added = res
        .json<UserRow>()
        .assignments.find((a) => a.roleName === 'Vendedor' && a.branchId === SC2.id)!;
      expect(added).toBeTruthy();
      // Los permisos viajan en el token: cambiarlos invalida los tokens ya emitidos.
      const after = (
        await f.q<{ v: number }>('select perm_version as v from app_user where id = $1', [
          target.id,
        ])
      )[0]!.v;
      expect(after).toBe(before + 1);
      const dup = await f.request('POST', url(`/${target.id}/roles`), admin, {
        roleId: role('Vendedor').id,
        branchId: SC2.id,
        reason: 'otra vez',
      });
      expect([dup.statusCode, code(dup)]).toEqual([409, 'ALREADY_ASSIGNED']);
      const adminRole = roles.find((r) => r.isAdminRole)!;
      const toAdmin = await f.request('POST', url(`/${target.id}/roles`), admin, {
        roleId: adminRole.id,
        reason: 'prueba',
      });
      expect([toAdmin.statusCode, code(toAdmin)]).toEqual([409, 'ADMIN_ROLE_CONSOLE_ONLY']);
      const removed = await f.request('DELETE', url(`/${target.id}/roles/${added.id}`), admin, {
        reason: 'Ya no cubre ese turno',
      });
      expect(removed.statusCode, removed.body).toBe(200);
      expect(removed.json<UserRow>().assignments.some((a) => a.id === added.id)).toBe(false);
      const audit = await f.q<{ action: string }>(
        `select action from audit_event where entity_id = $1 and action in ('role.assigned','role.unassigned') order by occurred_at`,
        [target.id],
      );
      expect(audit.map((a) => a.action).slice(-2)).toEqual(['role.assigned', 'role.unassigned']);
    });

    it('una asignación de otro usuario no se puede quitar por este usuario (404)', async () => {
      const other = (await users()).find(
        (u) => u.username !== name && !u.isSelf && u.assignments.length > 0,
      )!;
      const res = await f.request(
        'DELETE',
        url(`/${target.id}/roles/${other.assignments[0]!.id}`),
        admin,
        { reason: 'prueba' },
      );
      expect(res.statusCode).toBe(404);
    });
  });

  describe('matriz de permisos', () => {
    let matrix: Matrix;
    const matrixOf = async (token = admin) => (await f.get('/api/v1/roles', token)).json<Matrix>();

    it('muestra todos los roles con sus permisos y el ADMIN bloqueado', async () => {
      matrix = await matrixOf();
      const adminRole = matrix.roles.find((r) => r.isAdminRole)!;
      expect(adminRole.locked).toBe(true);
      expect(adminRole.permissions.length).toBe(matrix.permissions.length);
      expect(matrix.roles.filter((r) => r.locked)).toHaveLength(1);
      const seller = matrix.roles.find((r) => r.name === 'Vendedor')!;
      expect(seller.locked).toBe(false);
      expect(seller.permissions).toContain('venta.crear');
    });

    it('cuenta cuántos usuarios tiene cada rol (no el id de la asignación)', async () => {
      const counted = await f.q<{ id: string; n: number }>(
        `select r.id, (select count(distinct a.user_id)::int from user_role_assignment a
                       where a.role_id = r.id) as n
         from role r where r.organization_id = $1`,
        [ORG],
      );
      expect(counted.some((c) => c.n > 0)).toBe(true);
      for (const c of counted) {
        expect(matrix.roles.find((r) => r.id === c.id)!.userCount, c.id).toBe(c.n);
      }
    });

    it('edita los permisos de un rol: invalida los tokens de sus usuarios y queda auditado con motivo', async () => {
      const seller = matrix.roles.find((r) => r.name === 'Almacenista')!;
      const holder = (await users()).find((u) =>
        u.assignments.some((a) => a.roleId === seller.id),
      )!;
      const before = (
        await f.q<{ v: number }>('select perm_version as v from app_user where id = $1', [
          holder.id,
        ])
      )[0]!.v;
      const wanted = [
        ...seller.permissions.filter((p) => p !== 'stock.reubicar'),
        'inventario.ver',
      ].filter((p) => matrix.permissions.some((m) => m.key === p));
      const res = await f.request('PUT', `/api/v1/roles/${seller.id}/permissions`, admin, {
        permissions: wanted,
        reason: 'El dueño pidió que no reubique',
      });
      expect(res.statusCode, res.body).toBe(200);
      const updated = res.json<Matrix>().roles.find((r) => r.id === seller.id)!;
      expect(updated.permissions).toEqual([...new Set(wanted)].sort());
      expect(updated.permissions).not.toContain('stock.reubicar');
      const after = (
        await f.q<{ v: number }>('select perm_version as v from app_user where id = $1', [
          holder.id,
        ])
      )[0]!.v;
      expect(after).toBe(before + 1);
      const [event] = await f.q<{
        action: string;
        reason: string;
        before: { permissions: string[] };
        after: { permissions: string[] };
      }>(
        `select action, reason, before, after from audit_event where entity_id = $1 and action = 'role.permissions_changed'`,
        [seller.id],
      );
      expect(event!.reason).toContain('El dueño pidió que no reubique');
      expect(event!.before.permissions).toContain('stock.reubicar');
      expect(event!.after.permissions).not.toContain('stock.reubicar');
      // Sin cambios no hay evento ni sube la versión.
      const same = await f.request('PUT', `/api/v1/roles/${seller.id}/permissions`, admin, {
        permissions: wanted,
        reason: 'Sin cambios',
      });
      expect(same.statusCode).toBe(200);
      expect(
        (
          await f.q('select 1 from audit_event where entity_id = $1 and action = $2', [
            seller.id,
            'role.permissions_changed',
          ])
        ).length,
      ).toBe(1);
      matrix = await matrixOf();
    });

    it('el rol ADMIN no se edita; permisos inexistentes o de organización en un rol de sucursal, no', async () => {
      const adminRole = matrix.roles.find((r) => r.isAdminRole)!;
      const locked = await f.request('PUT', `/api/v1/roles/${adminRole.id}/permissions`, admin, {
        permissions: [],
        reason: 'Intento de vaciar al admin',
      });
      expect([locked.statusCode, code(locked)]).toEqual([409, 'ROLE_LOCKED']);
      expect((await matrixOf()).roles.find((r) => r.isAdminRole)!.permissions.length).toBe(
        matrix.permissions.length,
      );
      const sellerRole = matrix.roles.find((r) => r.name === 'Vendedor')!;
      const unknown = await f.request('PUT', `/api/v1/roles/${sellerRole.id}/permissions`, admin, {
        permissions: ['venta.crear', 'inventado.todo'],
        reason: 'Permiso inventado',
      });
      expect([unknown.statusCode, code(unknown)]).toEqual([422, 'UNKNOWN_PERMISSION']);
      const orgPermission = matrix.permissions.find((p) => p.scope === 'ORGANIZATION')!;
      const misplaced = await f.request(
        'PUT',
        `/api/v1/roles/${sellerRole.id}/permissions`,
        admin,
        {
          permissions: [orgPermission.key],
          reason: 'De organización en sucursal',
        },
      );
      expect([misplaced.statusCode, code(misplaced)]).toEqual([
        422,
        'ORGANIZATION_PERMISSION_IN_BRANCH_ROLE',
      ]);
      const noReason = await f.request('PUT', `/api/v1/roles/${sellerRole.id}/permissions`, admin, {
        permissions: [],
      });
      expect(noReason.statusCode).toBe(422);
      const alien = await f.request(
        'PUT',
        `/api/v1/roles/00000000-0000-4000-8000-000000000000/permissions`,
        admin,
        {
          permissions: [],
          reason: 'Rol que no existe',
        },
      );
      expect(alien.statusCode).toBe(404);
      // Nada de eso tocó al Vendedor.
      expect((await matrixOf()).roles.find((r) => r.id === sellerRole.id)!.permissions).toEqual(
        sellerRole.permissions,
      );
    });
  });
});
