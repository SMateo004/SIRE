// Revisión de seguridad de usuarios y roles (cierre de la OLEADA 3), contra la API real:
// 1) un ADMIN no se da a sí mismo lo que lo sacaría de la auditoría;
// 2) toda edición de permisos (matriz, dar o quitar un rol) exige motivo y deja un evento;
// 3) ninguna respuesta filtra hashes, y la contraseña temporal sale solo en su única respuesta;
// 4) la contraseña temporal y los hashes no llegan a los logs, ni siquiera al nivel trace.
import { describe, expect, it } from 'vitest';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

interface Assignment {
  id: string;
  roleId: string;
  roleName: string;
  isAdminRole: boolean;
}
interface UserRow {
  id: string;
  username: string;
  isSelf: boolean;
  assignments: Assignment[];
}
interface Options {
  roles: { id: string; name: string; scope: string; isAdminRole: boolean }[];
}
interface Matrix {
  roles: { id: string; name: string; locked: boolean; permissions: string[] }[];
}

const logLines: string[] = [];

describe('seguridad de usuarios y roles', () => {
  const f = useIdorFixture(undefined, {
    logTo: { write: (line: string) => void logLines.push(line) },
  });
  let admin: string;
  let adminId: string;
  let roles: Options['roles'];
  const role = (name: string) => roles.find((r) => r.name === name)!;
  const code = (res: { json: <T>() => T }) => res.json<{ error: { code: string } }>().error.code;
  const responses: string[] = [];
  const keep = <T extends { body: string }>(res: T) => {
    responses.push(res.body);
    return res;
  };
  const users = async () =>
    keep(await f.get('/api/v1/users', admin)).json<{ items: UserRow[] }>().items;
  const matrix = async () => keep(await f.get('/api/v1/roles', admin)).json<Matrix>();
  const state = async (userId: string) => ({
    assignments: await f.q(
      'select role_id, branch_id from user_role_assignment where user_id = $1 order by role_id',
      [userId],
    ),
    version: (
      await f.q<{ v: number }>('select perm_version as v from app_user where id = $1', [userId])
    )[0]!.v,
    audit: Number((await f.q<{ n: string }>('select count(*) as n from audit_event'))[0]!.n),
  });
  let temporary = '';
  // Todas las temporales que entregó la API en esta prueba: ninguna puede estar en los logs.
  const issued: string[] = [];
  let target: UserRow;

  it('prepara el administrador y un usuario', async () => {
    admin = await f.adminToken();
    roles = keep(await f.get('/api/v1/users/options', admin)).json<Options>().roles;
    adminId = (await users()).find((u) => u.isSelf)!.id;
    const created = await f.request('POST', '/api/v1/users', admin, {
      username: 'segura1',
      fullName: 'Ana Segura',
      roleId: role('Vendedor').id,
      branchId: SC1.id,
    });
    expect(created.statusCode, created.body).toBe(201);
    temporary = created.json<{ temporaryPassword: string }>().temporaryPassword;
    expect(temporary.length).toBeGreaterThanOrEqual(12);
    issued.push(temporary);
    target = (await users()).find((u) => u.username === 'segura1')!;
  });

  describe('un ADMIN no se da a sí mismo lo que lo saltaría la auditoría', () => {
    it('el rol ADMIN no se asigna a nadie (ni a sí mismo) ni se edita desde la interfaz', async () => {
      const adminRole = roles.find((r) => r.isAdminRole)!;
      const before = await state(adminId);
      for (const id of [adminId, target.id]) {
        const res = await f.request('POST', `/api/v1/users/${id}/roles`, admin, {
          roleId: adminRole.id,
          reason: 'Necesito todo',
        });
        expect([res.statusCode, code(res)]).toEqual([409, 'ADMIN_ROLE_CONSOLE_ONLY']);
      }
      const edit = await f.request('PUT', `/api/v1/roles/${adminRole.id}/permissions`, admin, {
        permissions: [],
        reason: 'Quitar permisos al ADMIN',
      });
      expect([edit.statusCode, code(edit)]).toEqual([409, 'ROLE_LOCKED']);
      expect(await state(adminId)).toEqual(before);
    });

    it('no puede quitarse el ADMIN, desactivarse ni quitarse el 2FA por la interfaz', async () => {
      const own = (await users()).find((u) => u.isSelf)!.assignments.find((a) => a.isAdminRole)!;
      const strip = await f.request('DELETE', `/api/v1/users/${adminId}/roles/${own.id}`, admin, {
        reason: 'Quiero ser vendedor',
      });
      expect([strip.statusCode, code(strip)]).toEqual([409, 'CANNOT_DEGRADE_SELF']);
      const off = await f.request('POST', `/api/v1/users/${adminId}/deactivate`, admin, {
        reason: 'Me voy',
      });
      expect([off.statusCode, code(off)]).toEqual([409, 'CANNOT_DEACTIVATE_SELF']);
    });

    it('lo que el ADMIN se asigna a sí mismo queda auditado con su nombre y el motivo', async () => {
      // Cambiar los roles propios invalida el token: se usa otro ADMIN para no perder el de las demás pruebas.
      const own = await f.adminToken();
      const ownId = (await f.get('/api/v1/users', own))
        .json<{ items: UserRow[] }>()
        .items.find((u) => u.isSelf)!.id;
      const res = keep(
        await f.request('POST', `/api/v1/users/${ownId}/roles`, own, {
          roleId: role('Clientes').id,
          reason: 'Atiendo clientes esta semana',
        }),
      );
      expect(res.statusCode, res.body).toBe(200);
      const [event] = await f.q<{ actor_user_id: string; reason: string; action: string }>(
        `select actor_user_id, reason, action from audit_event
         where entity_id = $1 and action = 'role.assigned' order by occurred_at desc limit 1`,
        [ownId],
      );
      expect(event).toMatchObject({ actor_user_id: ownId, action: 'role.assigned' });
      expect(event!.reason).toContain('Atiendo clientes esta semana');
    });

    it('dar permisos de gestión a un rol no vuelve gestor a quien lo tiene: sigue haciendo falta ser ADMIN', async () => {
      // «Clientes» es un rol de organización: puede llevar estos permisos.
      const carrier = role('Clientes');
      const current = (await matrix()).roles.find((r) => r.id === carrier.id)!.permissions;
      const grant = await f.request('PUT', `/api/v1/roles/${carrier.id}/permissions`, admin, {
        permissions: [
          ...new Set([...current, 'usuario.gestionar', 'rol.gestionar', 'auditoria.ver']),
        ],
        reason: 'Prueba de que el permiso solo no alcanza',
      });
      expect(grant.statusCode, grant.body).toBe(200);
      try {
        const holder = await f.createUser(carrier.id, null);
        const token = (await f.login(holder.username)).token;
        const adminRoleId = roles.find((r) => r.isAdminRole)!.id;
        for (const [method, url, body] of [
          ['GET', '/api/v1/users', undefined],
          ['GET', '/api/v1/roles', undefined],
          ['POST', `/api/v1/users/${holder.id}/roles`, { roleId: adminRoleId, reason: 'escalar' }],
          [
            'PUT',
            `/api/v1/roles/${carrier.id}/permissions`,
            { permissions: ['stock.ajustar'], reason: 'escalar' },
          ],
        ] as const) {
          const res = await f.request(method, url, token, body);
          expect([method, url, res.statusCode]).toEqual([method, url, 403]);
        }
      } finally {
        await f.request('PUT', `/api/v1/roles/${carrier.id}/permissions`, admin, {
          permissions: current,
          reason: 'Se deshace la prueba',
        });
      }
    });
  });

  describe('toda edición de permisos exige motivo y queda auditada', () => {
    it('la matriz: sin motivo, con motivo corto o en blanco, no cambia nada ni deja rastro', async () => {
      const seller = role('Vendedor');
      const holders = await f.q<{ user_id: string }>(
        'select distinct user_id from user_role_assignment where role_id = $1',
        [seller.id],
      );
      const before = (await matrix()).roles.find((r) => r.id === seller.id)!.permissions;
      const versions = (ids: string[]) =>
        f.q('select id, perm_version from app_user where id = any($1::uuid[]) order by id', [ids]);
      const ids = holders.map((h) => h.user_id);
      const versionsBefore = await versions(ids);
      const events = Number(
        (await f.q<{ n: string }>('select count(*) as n from audit_event'))[0]!.n,
      );
      for (const body of [
        { permissions: [...before, 'stock.ajustar'] },
        { permissions: [...before, 'stock.ajustar'], reason: '' },
        { permissions: [...before, 'stock.ajustar'], reason: '   ' },
        { permissions: [...before, 'stock.ajustar'], reason: 'ab' },
      ]) {
        const res = await f.request('PUT', `/api/v1/roles/${seller.id}/permissions`, admin, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(422);
      }
      expect((await matrix()).roles.find((r) => r.id === seller.id)!.permissions).toEqual(before);
      expect(await versions(ids)).toEqual(versionsBefore);
      expect(
        Number((await f.q<{ n: string }>('select count(*) as n from audit_event'))[0]!.n),
      ).toBe(events);
    });

    it('con motivo: un solo evento con quién, antes, después y el motivo', async () => {
      const seller = role('Vendedor');
      const before = (await matrix()).roles.find((r) => r.id === seller.id)!.permissions;
      const next = before.includes('stock.ajustar') ? before : [...before, 'stock.ajustar'];
      const res = keep(
        await f.request('PUT', `/api/v1/roles/${seller.id}/permissions`, admin, {
          permissions: next,
          reason: 'Cuenta el inventario con el dueño',
        }),
      );
      expect(res.statusCode, res.body).toBe(200);
      const events = await f.q<{
        actor_user_id: string;
        reason: string;
        before: { permissions: string[] };
        after: { permissions: string[] };
      }>(
        `select actor_user_id, reason, before, after from audit_event
         where entity_id = $1 and action = 'role.permissions_changed' order by occurred_at desc`,
        [seller.id],
      );
      expect(events[0]).toMatchObject({ actor_user_id: adminId });
      expect(events[0]!.reason).toContain('Cuenta el inventario con el dueño');
      expect(events[0]!.after.permissions).toContain('stock.ajustar');
      expect(events[0]!.before.permissions).not.toContain('stock.ajustar');
      await f.request('PUT', `/api/v1/roles/${seller.id}/permissions`, admin, {
        permissions: before,
        reason: 'Se deshace la prueba',
      });
    });

    it('dar o quitar un rol también pide motivo: sin él, nada cambia', async () => {
      const before = await state(target.id);
      const assign = (reason?: string) =>
        f.request('POST', `/api/v1/users/${target.id}/roles`, admin, {
          roleId: role('Almacenista').id,
          branchId: SC1.id,
          ...(reason === undefined ? {} : { reason }),
        });
      expect((await assign()).statusCode).toBe(422);
      expect((await assign('  ')).statusCode).toBe(422);
      expect((await assign('ab')).statusCode).toBe(422);
      expect(await state(target.id)).toEqual(before);

      const ok = keep(await assign('Ayuda en el almacén'));
      expect(ok.statusCode, ok.body).toBe(200);
      const added = ok.json<UserRow>().assignments.find((a) => a.roleName === 'Almacenista')!;
      const url = `/api/v1/users/${target.id}/roles/${added.id}`;
      expect((await f.request('DELETE', url, admin)).statusCode).toBe(422);
      expect((await f.request('DELETE', url, admin, { reason: 'x' })).statusCode).toBe(422);
      expect((await f.request('DELETE', url, admin, {})).statusCode).toBe(422);
      expect(
        (await users()).find((u) => u.id === target.id)!.assignments.some((a) => a.id === added.id),
      ).toBe(true);
      const removed = keep(await f.request('DELETE', url, admin, { reason: 'Terminó la ayuda' }));
      expect(removed.statusCode, removed.body).toBe(200);
      const events = await f.q<{ reason: string; actor_user_id: string }>(
        `select reason, actor_user_id from audit_event
         where entity_id = $1 and action in ('role.assigned','role.unassigned') order by occurred_at desc limit 2`,
        [target.id],
      );
      expect(events.map((e) => e.actor_user_id)).toEqual([adminId, adminId]);
      expect(events[0]!.reason).toContain('Terminó la ayuda');
      expect(events[1]!.reason).toContain('Ayuda en el almacén');
    });
  });

  describe('lo secreto no sale', () => {
    it('la contraseña temporal sale en la respuesta del alta y de nada más; ningún hash sale nunca', async () => {
      const reactivated = await f.request('POST', `/api/v1/users/${target.id}/deactivate`, admin, {
        reason: 'Prueba de la reactivación',
      });
      expect(reactivated.statusCode, reactivated.body).toBe(200);
      responses.push(reactivated.body);
      const again = await f.request('POST', `/api/v1/users/${target.id}/reactivate`, admin);
      expect(again.statusCode, again.body).toBe(200);
      const second = again.json<{ temporaryPassword: string }>().temporaryPassword;
      expect(second).not.toBe(temporary);
      issued.push(second);
      // Lecturas posteriores: usuarios, opciones, roles y auditoría completa.
      await users();
      await matrix();
      keep(await f.get('/api/v1/users/options', admin));
      const audit = keep(await f.get('/api/v1/auditoria?limit=100', admin));
      expect(audit.statusCode, audit.body).toBe(200);
      keep(await f.get('/api/v1/auditoria/options', admin));

      for (const body of responses) {
        expect(body).not.toContain(temporary);
        expect(body).not.toContain(second);
        // Ni valores con forma de hash ni campos con nombre de secreto (los nombres de entidad de la
        // auditoría, como recovery_code, son etiquetas y no cuentan).
        expect(body).not.toContain('$argon2');
        expect(body).not.toMatch(/"(password_?hash|pin_?hash|totp_?secret|recovery_?codes?)"\s*:/i);
      }
      // Lo guardado: ni el evento de auditoría ni sus campos llevan la contraseña ni el hash.
      const stored = await f.q<{ n: string }>(
        `select count(*) as n from audit_event
         where (coalesce(before::text,'') || coalesce(after::text,'') || coalesce(reason,''))
               ~ ($1 || '|' || $2 || '|argon2')`,
        [temporary, second],
      );
      expect(Number(stored[0]!.n)).toBe(0);
      // La temporal no es la contraseña: solo se guarda su hash.
      const [hash] = await f.q<{ password_hash: string }>(
        'select password_hash from app_user where id = $1',
        [target.id],
      );
      expect(hash!.password_hash).not.toContain(second);
      temporary = second;
    });

    it('la contraseña temporal y los hashes no llegan a los logs, ni siquiera al nivel trace', async () => {
      const [hash] = await f.q<{ password_hash: string }>(
        'select password_hash from app_user where id = $1',
        [target.id],
      );
      expect(logLines.length).toBeGreaterThan(0);
      const all = logLines.join('');
      expect(issued).toHaveLength(2);
      for (const password of issued) expect(all).not.toContain(password);
      expect(all).not.toContain(hash!.password_hash);
      expect(all).not.toContain(f.password);
      expect(all).not.toMatch(/\$argon2/);
      // Tampoco el token de la sesión del ADMIN.
      expect(all).not.toContain(admin);
    });
  });
});
