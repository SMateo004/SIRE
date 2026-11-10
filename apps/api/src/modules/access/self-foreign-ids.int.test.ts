import 'reflect-metadata';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { listRoutes, readRouteAccess } from '../../infra/http/index.js';
import { SC1, useIdorFixture } from '../../testing/idor-fixture.js';

const NEW_PASSWORD = `llanta-azul-${randomBytes(9).toString('base64url')}`;
const FOREIGN_FIELDS = ['userId', 'targetId', 'sessionId'];

describe('una ruta @Self no acepta el id de otra cuenta (B6-17)', () => {
  const f = useIdorFixture();

  // Entrada válida de cada ruta: así el 422 solo puede venir del campo ajeno.
  const validBody = (label: string): Record<string, unknown> => {
    switch (label) {
      case 'POST auth/password':
        return { currentPassword: f.password, newPassword: NEW_PASSWORD };
      case 'POST auth/reauth':
        return { currentPassword: f.password };
      case 'POST auth/active-branch':
        return { branchCode: SC1.code };
      case 'POST auth/mfa/enroll/confirm':
      case 'POST auth/mfa/verify':
      case 'POST auth/mfa/step-up':
      case 'POST auth/mfa/recovery-codes':
        return { code: '000000' };
      default:
        return {};
    }
  };

  async function victimState(id: string) {
    const [row] = await f.q(
      `select u.password_hash, u.status, u.perm_version,
         (select count(*) from auth_session s where s.user_id = u.id and s.revoked_at is null) as sessions,
         (select m.confirmed_at from user_mfa m where m.user_id = u.id) as mfa_confirmed,
         (select count(*) from user_mfa_recovery_code c where c.user_id = u.id) as recovery_codes
       from app_user u where u.id = $1`,
      [id],
    );
    return row;
  }

  it('422 en cada ruta y campo, y la contraseña, las sesiones y el 2FA de la otra cuenta no cambian', async () => {
    const victim = await f.createSeller();
    await f.enroll((await f.login(victim.username)).token);
    const before = await victimState(victim.id);
    const [session] = await f.q<{ id: string }>(
      'select id from auth_session where user_id = $1 and revoked_at is null limit 1',
      [victim.id],
    );
    const value = (field: string) => (field === 'sessionId' ? session!.id : victim.id);

    const { token: fullToken } = await f.login((await f.createSeller()).username);
    // /auth/mfa/verify solo acepta el alcance mfa_verify: otra cuenta con 2FA ya confirmado.
    const withMfa = await f.createSeller();
    await f.enroll((await f.login(withMfa.username)).token);
    const { token: verifyToken, scope } = await f.login(withMfa.username);
    expect(scope).toBe('mfa_verify');

    const routes = listRoutes(
      f.app.get(DiscoveryService, { strict: false }),
      f.app.get(MetadataScanner, { strict: false }),
    ).filter((route) => readRouteAccess(route.handler, route.controller)?.kind === 'self');
    expect(routes).toHaveLength(12);

    for (const route of routes) {
      const url = `/api/v1/${route.path}`;
      const token = route.label === 'POST auth/mfa/verify' ? verifyToken : fullToken;
      const method = route.method as 'GET' | 'POST';
      const body = method === 'POST' ? validBody(route.label) : undefined;
      for (const field of FOREIGN_FIELDS) {
        const inQuery = await f.request(method, `${url}?${field}=${value(field)}`, token, body);
        expect(inQuery.statusCode, `${route.label} ?${field}`).toBe(422);
        if (method === 'POST') {
          const inBody = await f.request(method, url, token, { ...body, [field]: value(field) });
          expect(inBody.statusCode, `${route.label} body.${field}`).toBe(422);
        }
      }
    }
    expect(await victimState(victim.id)).toEqual(before);
  });
});
