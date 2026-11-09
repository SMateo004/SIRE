import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { useIdorFixture } from '../../testing/idor-fixture.js';

// B6-10: el guard no afloja lo que ya exigían los servicios. "A un ADMIN solo lo resetea otro ADMIN"
// sigue en password.int.test.ts.
describe('resets con @RequirePermission (B6-10)', () => {
  const f = useIdorFixture();

  it.each(['password-reset', 'mfa-reset'])(
    '%s sin usuario.gestionar da el mismo 403 con un id real y con uno inexistente',
    async (action) => {
      const { token } = await f.login((await f.createSeller()).username);
      const target = await f.createSeller();
      const payload = action === 'password-reset' ? { actorPassword: f.password } : {};
      const real = await f.request('POST', `/api/v1/users/${target.id}/${action}`, token, payload);
      const missing = await f.request(
        'POST',
        `/api/v1/users/${randomUUID()}/${action}`,
        token,
        payload,
      );
      expect(real.statusCode).toBe(403);
      expect(f.errorShape(real)).toEqual(f.errorShape(missing));
    },
  );

  it.each(['password-reset', 'mfa-reset'])(
    '%s: un ADMIN sin paso reciente sigue recibiendo STEP_UP_REQUIRED',
    async (action) => {
      const token = await f.adminToken();
      await f.q('update auth_session set mfa_verified_at = null');
      const target = await f.createSeller();
      const payload = action === 'password-reset' ? { actorPassword: f.password } : {};
      const res = await f.request('POST', `/api/v1/users/${target.id}/${action}`, token, payload);
      expect(res.statusCode).toBe(403);
      expect(res.json<{ error: { code: string } }>().error.code).toBe('STEP_UP_REQUIRED');
    },
  );
});
