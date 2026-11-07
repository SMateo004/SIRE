import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { type TokenScope } from '@sisrep/shared';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { ResetMfaError, resetMfa } from '../../cli/reset-mfa-core.js';
import { DEV_SEED, seedDev } from '../../cli/seed-dev.js';
import {
  base32Encode,
  generateTemporaryPassword,
  keyedHash,
  openSecret,
  PasswordHasher,
} from '../../infra/crypto/index.js';
import { createLogger, PinoNestLogger } from '../../infra/logging/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { enrollMfa, secretFromUri, totpNow } from '../../testing/mfa-client.js';
import { REFRESH_COOKIE } from './index.js';
import {
  formatRecoveryCode,
  MfaKeys,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
} from './internal/mfa.service.js';

// ADR-020 y ADR-025 contra PostgreSQL real y por HTTP. Los vectores de RFC 6238, la ventana de ±1
// paso y el cifrado del secreto con otra llave están además en infra/crypto/totp.test.ts.

// Contraseña de las cuentas de prueba: se genera en cada corrida, no queda escrita en el repo.
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;
const sellerRoleId = DEV_SEED.roles[1].id;
const adminRoleId = DEV_SEED.roles[0].id;
const sc1 = DEV_SEED.branches[1].id;
const orgId = DEV_SEED.organization.id;
// ADR-019: el alfabeto sin caracteres ambiguos; ADR-025 §1: 16 caracteres en grupos de 4.
const RECOVERY_CODE = /^[A-HJ-NP-Za-km-z2-9]{4}(-[A-HJ-NP-Za-km-z2-9]{4}){3}$/;

let ipSeq = 0;
const nextIp = () => `10.50.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

describe('2FA TOTP, códigos de recuperación y paso reciente (ADR-020, ADR-025)', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let app: NestFastifyApplication;
  let keys: MfaKeys;
  const hasher = new PasswordHasher();
  const logLines: string[] = [];

  const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
    (await conn.pool.query(text, values)).rows as T[];
  const post = (url: string, token: string | null, payload?: unknown, ip = nextIp()) =>
    app.inject({
      method: 'POST',
      url,
      remoteAddress: ip,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
  const get = (url: string, token: string) =>
    app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
  const login = async (username: string, ip = nextIp()) => {
    const res = await post('/api/v1/auth/login', null, { username, password: PASSWORD }, ip);
    expect(res.statusCode).toBe(200);
    return res.json<{ accessToken: string; scope: TokenScope }>();
  };
  const verify = (token: string, body: Record<string, string>, ip?: string) =>
    post('/api/v1/auth/mfa/verify', token, body, ip);
  const stepUp = (token: string, code: string, ip?: string) =>
    post('/api/v1/auth/mfa/step-up', token, { code }, ip);
  const resetPassword = (token: string, targetId: string) =>
    post(`/api/v1/users/${targetId}/password-reset`, token, { actorPassword: PASSWORD });
  const resetMfaOf = (token: string, targetId: string) =>
    post(`/api/v1/users/${targetId}/mfa-reset`, token);

  let userSeq = 0;
  async function createUser(
    roleId: string = sellerRoleId,
  ): Promise<{ id: string; username: string }> {
    const username = `mfa${++userSeq}`;
    const [user] = await q<{ id: string }>(
      `insert into app_user (organization_id, username, full_name, password_hash, status)
       values ($1, $2, 'Usuario de prueba', $3, 'ACTIVE') returning id`,
      [orgId, username, await hasher.hash(PASSWORD)],
    );
    await q('insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, $3)', [
      user!.id,
      roleId,
      roleId === adminRoleId ? null : sc1,
    ]);
    return { id: user!.id, username };
  }

  // ADMIN con el 2FA enrolado por la API: devuelve el token full de la confirmación (que vale como
  // paso reciente), el secreto y los códigos.
  async function enrolledAdmin() {
    const user = await createUser(adminRoleId);
    const ip = nextIp();
    const { accessToken, scope } = await login(user.username, ip);
    expect(scope).toBe('mfa_enroll');
    return { ...user, ...(await enrollMfa(app, accessToken, ip)) };
  }
  // El TOTP del paso actual ya se usó en la confirmación: el test simula que pasó el paso.
  const forgetLastStep = (userId: string) =>
    q('update user_mfa set last_used_step = null where user_id = $1', [userId]);
  const ageStepUp = (userId: string, seconds: number) =>
    q(
      `update auth_session set mfa_verified_at = now() - make_interval(secs => $2)
       where user_id = $1 and revoked_at is null`,
      [userId, seconds],
    );
  const activeSessions = async (userId: string) =>
    Number(
      (
        await q<{ n: string }>(
          'select count(*) as n from auth_session where user_id = $1 and revoked_at is null',
          [userId],
        )
      )[0]!.n,
    );
  const auditOf = (action: string, entityId: string) =>
    q<{ actor_user_id: string | null; request_id: string | null }>(
      'select actor_user_id, request_id from audit_event where action = $1 and entity_id = $2',
      [action, entityId],
    );

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    await seedDev(conn.db, { nodeEnv: 'test', allow: true, password: PASSWORD }, hasher);

    const config = testAppConfig({ databaseUrl: tdb.url('app_rw'), logLevel: 'debug' });
    const stream = new Writable({
      write(chunk: Buffer, _e, done) {
        logLines.push(chunk.toString());
        done();
      },
    });
    const logger = createLogger(config, stream);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config, logger)],
    }).compile();
    app = await configureApp(
      moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger, config), {
        logger: new PinoNestLogger(logger),
      }),
      logger,
    );
    await app.getHttpAdapter().getInstance().ready();
    keys = app.get(MfaKeys, { strict: false });
  });

  afterAll(async () => {
    await app?.close();
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  describe('enrolamiento y desafío (ADR-020)', () => {
    it('1. un ADMIN sin 2FA confirmado no pasa de mfa_enroll; al confirmar, full, 10 códigos y evento', async () => {
      const admin = await createUser(adminRoleId);
      const ip = nextIp();
      const { accessToken, scope } = await login(admin.username, ip);
      expect(scope).toBe('mfa_enroll');
      expect((await get('/api/v1/auth/me', accessToken)).statusCode).toBe(403);

      const enroll = await post('/api/v1/auth/mfa/enroll', accessToken, undefined, ip);
      expect(enroll.statusCode).toBe(200);
      expect(enroll.headers['cache-control']).toBe('no-store');
      const secret = secretFromUri(enroll.json<{ otpauthUri: string }>().otpauthUri);

      // Un código incorrecto no confirma: sigue en mfa_enroll.
      const wrong = await post('/api/v1/auth/mfa/enroll/confirm', accessToken, {
        code: totpNow(secret, -3),
      });
      expect(wrong.statusCode).toBe(401);
      expect(wrong.json()).toMatchObject({ error: { code: 'MFA_FAILED' } });
      expect((await get('/api/v1/auth/me', accessToken)).statusCode).toBe(403);

      const confirm = await post('/api/v1/auth/mfa/enroll/confirm', accessToken, {
        code: totpNow(secret),
      });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.headers['cache-control']).toBe('no-store');
      const body = confirm.json<{ accessToken: string; scope: string; recoveryCodes: string[] }>();
      expect(body.scope).toBe('full');
      expect(body.recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT);
      for (const code of body.recoveryCodes) expect(code).toMatch(RECOVERY_CODE);
      expect(new Set(body.recoveryCodes).size).toBe(RECOVERY_CODE_COUNT);
      expect((await get('/api/v1/auth/me', body.accessToken)).statusCode).toBe(200);
      expect((await auditOf('mfa.enrolled', admin.id)).map((e) => e.actor_user_id)).toEqual([
        admin.id,
      ]);
      // Ya confirmado, ni con full se vuelve a enrolar: 403.
      const again = await post('/api/v1/auth/mfa/enroll', body.accessToken);
      expect(again.statusCode).toBe(403);
      expect(again.json()).toMatchObject({ error: { code: 'MFA_ALREADY_CONFIRMED' } });
      const reconfirm = await post('/api/v1/auth/mfa/enroll/confirm', body.accessToken, {
        code: totpNow(secret, 1),
      });
      expect(reconfirm.statusCode).toBe(403);
      expect(reconfirm.json()).toMatchObject({ error: { code: 'MFA_ALREADY_CONFIRMED' } });
    });

    it('2. el secreto no se guarda en claro; con otra llave no se descifra', async () => {
      const admin = await enrolledAdmin();
      const [row] = await q<{ totp_secret_encrypted: Buffer }>(
        'select totp_secret_encrypted from user_mfa where user_id = $1',
        [admin.id],
      );
      const sealed = row!.totp_secret_encrypted;
      expect(sealed.includes(admin.secret)).toBe(false);
      expect(openSecret(keys.encryption, sealed).equals(admin.secret)).toBe(true);
      const other = { current: { id: keys.encryption.current.id, key: randomBytes(32) } };
      expect(() => openSecret(other, sealed)).toThrow();
    });

    it('3. con 2FA confirmado, el login da mfa_verify; un TOTP da full; el mismo código no sirve dos veces', async () => {
      const admin = await enrolledAdmin();
      await forgetLastStep(admin.id);
      const { accessToken, scope } = await login(admin.username);
      expect(scope).toBe('mfa_verify');
      expect((await get('/api/v1/auth/me', accessToken)).statusCode).toBe(403);

      const code = totpNow(admin.secret);
      const ok = await verify(accessToken, { code });
      expect(ok.statusCode).toBe(200);
      const full = ok.json<{ accessToken: string; scope: string }>();
      expect(full.scope).toBe('full');
      expect((await get('/api/v1/auth/me', full.accessToken)).statusCode).toBe(200);

      // Reutilización: el mismo código, en otra sesión, se rechaza.
      const second = await login(admin.username);
      expect((await verify(second.accessToken, { code })).statusCode).toBe(401);
      // El siguiente paso (+1, dentro de la ventana) sí sirve; dos pasos atrás, no.
      expect(
        (await verify(second.accessToken, { code: totpNow(admin.secret, -2) })).statusCode,
      ).toBe(401);
      expect(
        (await verify(second.accessToken, { code: totpNow(admin.secret, 1) })).statusCode,
      ).toBe(200);
    });

    it('4. el refresh de una sesión verificada sigue en full; uno sin verificar, en mfa_verify', async () => {
      const admin = await enrolledAdmin();
      await forgetLastStep(admin.id);
      const ip = nextIp();
      const res = await post(
        '/api/v1/auth/login',
        null,
        { username: admin.username, password: PASSWORD },
        ip,
      );
      const cookie = res.cookies.find((c) => c.name === REFRESH_COOKIE)!;
      const refresh = () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          remoteAddress: nextIp(),
          headers: { origin: 'http://localhost:8080' },
          cookies: { [cookie.name]: cookie.value },
        });
      const before = await refresh();
      expect(before.json<{ scope: string }>().scope).toBe('mfa_verify');
      cookie.value = before.cookies.find((c) => c.name === cookie.name)!.value;

      const token = before.json<{ accessToken: string }>().accessToken;
      expect((await verify(token, { code: totpNow(admin.secret) })).statusCode).toBe(200);
      expect((await refresh()).json<{ scope: string }>().scope).toBe('full');
    });

    it('17. la rotación del refresh conserva mfa_verified_at con la hora original, sin renovarla', async () => {
      const admin = await enrolledAdmin();
      await forgetLastStep(admin.id);
      const ip = nextIp();
      const res = await post(
        '/api/v1/auth/login',
        null,
        { username: admin.username, password: PASSWORD },
        ip,
      );
      let cookie = res.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;
      const challenge = res.json<{ accessToken: string }>().accessToken;
      expect((await verify(challenge, { code: totpNow(admin.secret) }, ip)).statusCode).toBe(200);
      const verifiedAt = async () =>
        (
          await q<{ t: string }>(
            `select to_char(mfa_verified_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') as t
             from auth_session where user_id = $1 and revoked_at is null and mfa_verified_at is not null
             order by created_at desc limit 1`,
            [admin.id],
          )
        )[0]!.t;
      // Hace 4 min y 50 s: dentro de la ventana del paso reciente.
      await ageStepUp(admin.id, 4 * 60 + 50);
      const original = await verifiedAt();

      let token = '';
      for (let i = 0; i < 2; i++) {
        const rotated = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          remoteAddress: nextIp(),
          headers: { origin: 'http://localhost:8080' },
          cookies: { [REFRESH_COOKIE]: cookie },
        });
        expect(rotated.statusCode).toBe(200);
        expect(rotated.json<{ scope: string }>().scope).toBe('full');
        token = rotated.json<{ accessToken: string }>().accessToken;
        cookie = rotated.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;
        expect(await verifiedAt()).toBe(original);
      }
      // El paso reciente sigue contando desde la hora original: pasados los 5 min, el reset lo pide.
      await ageStepUp(admin.id, 5 * 60 + 1);
      const denied = await resetPassword(token, (await createUser()).id);
      expect(denied.json()).toMatchObject({ error: { code: 'STEP_UP_REQUIRED' } });
    });

    it('18. con 2FA confirmado, la contraseña sola no permite volver a enrolarlo: 403 y nada cambia', async () => {
      const admin = await enrolledAdmin();
      const before = await q('select * from user_mfa where user_id = $1', [admin.id]);
      const { accessToken, scope } = await login(admin.username);
      expect(scope).toBe('mfa_verify');
      expect((await post('/api/v1/auth/mfa/enroll', accessToken)).statusCode).toBe(403);
      expect(
        (
          await post('/api/v1/auth/mfa/enroll/confirm', accessToken, {
            code: totpNow(admin.secret),
          })
        ).statusCode,
      ).toBe(403);
      expect(await q('select * from user_mfa where user_id = $1', [admin.id])).toEqual(before);
      // Y el secreto original sigue sirviendo.
      await forgetLastStep(admin.id);
      expect((await verify(accessToken, { code: totpNow(admin.secret) })).statusCode).toBe(200);
    });

    it('19. un intento de enrolamiento sobre una cuenta ya confirmada da 403 y no gasta intentos', async () => {
      const admin = await enrolledAdmin();
      const attempts = async () =>
        Number(
          (
            await q<{ n: string }>(
              'select count(*) as n from login_attempt where lower(username_attempted) = lower($1)',
              [admin.username],
            )
          )[0]!.n,
        );
      const start = await attempts();
      for (let i = 0; i < 5; i++) {
        const enroll = await post('/api/v1/auth/mfa/enroll', admin.token);
        expect(enroll.statusCode).toBe(403);
        const confirm = await post('/api/v1/auth/mfa/enroll/confirm', admin.token, {
          code: totpNow(admin.secret),
        });
        expect(confirm.statusCode).toBe(403);
      }
      expect(await attempts()).toBe(start);
      expect((await get('/api/v1/auth/me', admin.token)).statusCode).toBe(200);
    });
  });

  describe('códigos de recuperación (ADR-025 §1)', () => {
    it('5. un código sirve una vez, con o sin guiones y espacios; la base guarda el HMAC', async () => {
      const admin = await enrolledAdmin();
      const [first, second] = admin.recoveryCodes;
      const rows = await q<{ code_hash: string; key_id: string }>(
        'select code_hash, key_id from user_mfa_recovery_code where user_id = $1',
        [admin.id],
      );
      expect(rows).toHaveLength(RECOVERY_CODE_COUNT);
      const stored = rows.map((r) => r.code_hash).join('\n');
      for (const code of admin.recoveryCodes) {
        expect(stored).not.toContain(normalizeRecoveryCode(code));
      }
      expect(rows.map((r) => r.code_hash)).toContain(
        keyedHash(keys.recoveryHmac.current.key, normalizeRecoveryCode(first!)).toString('hex'),
      );
      expect(new Set(rows.map((r) => r.key_id))).toEqual(new Set([keys.recoveryHmac.current.id]));

      const a = await login(admin.username);
      expect((await verify(a.accessToken, { recoveryCode: first! })).statusCode).toBe(200);
      const b = await login(admin.username);
      expect((await verify(b.accessToken, { recoveryCode: first! })).statusCode).toBe(401);
      // Sin guiones, con espacios.
      const spaced = normalizeRecoveryCode(second!)
        .replace(/(.{4})/g, '$1 ')
        .trim();
      expect((await verify(b.accessToken, { recoveryCode: spaced })).statusCode).toBe(200);
    });

    it('6. dos usos simultáneos del mismo código: uno pasa y el otro da 401', async () => {
      const admin = await enrolledAdmin();
      const code = admin.recoveryCodes[0]!;
      const [a, b] = await Promise.all([login(admin.username), login(admin.username)]);
      const results = await Promise.all([
        verify(a.accessToken, { recoveryCode: code }),
        verify(b.accessToken, { recoveryCode: code }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 401]);
    });

    it('7. regenerar invalida los anteriores; exige un TOTP vigente y deja evento', async () => {
      const admin = await enrolledAdmin();
      await forgetLastStep(admin.id);
      expect(
        (
          await post('/api/v1/auth/mfa/recovery-codes', admin.token, {
            code: totpNow(admin.secret, -3),
          })
        ).statusCode,
      ).toBe(401);
      const res = await post('/api/v1/auth/mfa/recovery-codes', admin.token, {
        code: totpNow(admin.secret),
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const fresh = res.json<{ recoveryCodes: string[] }>().recoveryCodes;
      expect(fresh).toHaveLength(RECOVERY_CODE_COUNT);

      const a = await login(admin.username);
      expect(
        (await verify(a.accessToken, { recoveryCode: admin.recoveryCodes[0]! })).statusCode,
      ).toBe(401);
      expect((await verify(a.accessToken, { recoveryCode: fresh[0]! })).statusCode).toBe(200);
      expect(await auditOf('mfa.recovery_codes_regenerated', admin.id)).toHaveLength(1);
    });

    it('8. con otra llave el código no verifica; con la anterior configurada, sí (rotación)', async () => {
      const admin = await enrolledAdmin();
      const original = keys.recoveryHmac;
      const rotated = { id: 'h-rotada', key: randomBytes(32) };
      try {
        keys.recoveryHmac = { current: rotated };
        const a = await login(admin.username);
        expect(
          (await verify(a.accessToken, { recoveryCode: admin.recoveryCodes[0]! })).statusCode,
        ).toBe(401);
        keys.recoveryHmac = { current: rotated, previous: original.current };
        expect(
          (await verify(a.accessToken, { recoveryCode: admin.recoveryCodes[1]! })).statusCode,
        ).toBe(200);
      } finally {
        keys.recoveryHmac = original;
      }
    });

    it('9. la búsqueda está acotada por user_id: el código de otra cuenta no sirve', async () => {
      const owner = await enrolledAdmin();
      const other = await enrolledAdmin();
      const a = await login(other.username);
      expect(
        (await verify(a.accessToken, { recoveryCode: owner.recoveryCodes[0]! })).statusCode,
      ).toBe(401);
      // El código del dueño sigue sin usar.
      const b = await login(owner.username);
      expect(
        (await verify(b.accessToken, { recoveryCode: owner.recoveryCodes[0]! })).statusCode,
      ).toBe(200);
    });

    it('10. los fallos con código de recuperación cuentan en ADR-023: al acumularlos, 429', async () => {
      const admin = await enrolledAdmin();
      const ip = nextIp();
      const { accessToken } = await login(admin.username, ip);
      // Código con el formato correcto que no es de la cuenta, generado en cada corrida.
      const wrong = formatRecoveryCode(generateTemporaryPassword(16));
      for (let i = 0; i < 3; i++) {
        const res = await verify(accessToken, { recoveryCode: wrong }, ip);
        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ error: { code: 'MFA_FAILED' } });
      }
      const throttled = await verify(accessToken, { recoveryCode: admin.recoveryCodes[0]! }, ip);
      expect(throttled.statusCode).toBe(429);
      expect(throttled.json()).toMatchObject({ error: { code: 'LOGIN_THROTTLED' } });
      expect(Number(throttled.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('paso reciente (ADR-025 §2)', () => {
    it('11. justo después de un login con TOTP, el reset de otro usuario funciona sin otro código', async () => {
      const admin = await enrolledAdmin();
      await forgetLastStep(admin.id);
      const { accessToken } = await login(admin.username);
      const full = (await verify(accessToken, { code: totpNow(admin.secret) })).json<{
        accessToken: string;
      }>().accessToken;
      expect((await resetPassword(full, (await createUser()).id)).statusCode).toBe(200);
    });

    it('12. sin TOTP en los últimos 5 minutos, 403 STEP_UP_REQUIRED; tras step-up, 200; a los 5 min y 1 s, otra vez 403', async () => {
      const admin = await enrolledAdmin();
      const target = await createUser();
      await ageStepUp(admin.id, 5 * 60 + 1);
      const denied = await resetPassword(admin.token, target.id);
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toMatchObject({ error: { code: 'STEP_UP_REQUIRED' } });

      await forgetLastStep(admin.id);
      const code = totpNow(admin.secret);
      expect((await stepUp(admin.token, code)).statusCode).toBe(204);
      expect((await resetPassword(admin.token, target.id)).statusCode).toBe(200);
      // El mismo código no renueva el paso reciente otra vez.
      expect((await stepUp(admin.token, code)).statusCode).toBe(401);

      await ageStepUp(admin.id, 4 * 60 + 50);
      expect((await resetMfaOf(admin.token, (await enrolledAdmin()).id)).statusCode).toBe(204);
      await ageStepUp(admin.id, 5 * 60 + 1);
      expect((await resetMfaOf(admin.token, (await enrolledAdmin()).id)).statusCode).toBe(403);
    });

    it('13. un login con código de recuperación no cuenta como paso reciente', async () => {
      const admin = await enrolledAdmin();
      const { accessToken } = await login(admin.username);
      const res = await verify(accessToken, { recoveryCode: admin.recoveryCodes[0]! });
      const full = res.json<{ accessToken: string; scope: string }>();
      expect(full.scope).toBe('full');
      const denied = await resetPassword(full.accessToken, (await createUser()).id);
      expect(denied.json()).toMatchObject({ error: { code: 'STEP_UP_REQUIRED' } });
    });
  });

  describe('reset del 2FA (ADR-020 §7)', () => {
    it('14. mfa-reset: ADMIN con paso reciente; revoca sesiones, deja evento y obliga a enrolar', async () => {
      const actor = await enrolledAdmin();
      const target = await enrolledAdmin();
      expect(await activeSessions(target.id)).toBeGreaterThan(0);

      const res = await resetMfaOf(actor.token, target.id);
      expect(res.statusCode).toBe(204);
      expect(await activeSessions(target.id)).toBe(0);
      expect((await get('/api/v1/auth/me', target.token)).statusCode).toBe(401);
      expect(
        await q('select 1 from user_mfa_recovery_code where user_id = $1', [target.id]),
      ).toHaveLength(0);
      expect((await auditOf('mfa.reset', target.id)).map((e) => e.actor_user_id)).toEqual([
        actor.id,
      ]);
      expect((await login(target.username)).scope).toBe('mfa_enroll');

      // Sobre sí mismo, 409; un vendedor, 403.
      expect((await resetMfaOf(actor.token, actor.id)).statusCode).toBe(409);
      const seller = await createUser();
      const sellerToken = (await login(seller.username)).accessToken;
      expect((await resetMfaOf(sellerToken, target.id)).statusCode).toBe(403);
    });

    it('15. reset-mfa: el sistema como actor, sesiones revocadas; sin 2FA, error', async () => {
      const admin = await enrolledAdmin();
      await resetMfa(conn.db, { username: admin.username });
      expect(await activeSessions(admin.id)).toBe(0);
      expect(await auditOf('mfa.reset', admin.id)).toEqual([
        { actor_user_id: null, request_id: 'cli:reset-mfa' },
      ]);
      expect((await login(admin.username)).scope).toBe('mfa_enroll');
      await expect(resetMfa(conn.db, { username: admin.username })).rejects.toThrow(ResetMfaError);
    });
  });

  it('16. ni el secreto, ni los TOTP, ni los códigos aparecen en el log ni en la auditoría', async () => {
    const before = logLines.length;
    const admin = await enrolledAdmin();
    await forgetLastStep(admin.id);
    const code = totpNow(admin.secret);
    const { accessToken } = await login(admin.username);
    await verify(accessToken, { code });
    const b = await login(admin.username);
    await verify(b.accessToken, { recoveryCode: admin.recoveryCodes[0]! });

    const log = logLines.slice(before).join('\n');
    const audit = (
      await q<{ t: string }>('select row_to_json(audit_event)::text as t from audit_event')
    )
      .map((r) => r.t)
      .join('\n');
    const secrets = [
      admin.secret.toString('hex'),
      admin.secret.toString('base64'),
      base32Encode(admin.secret),
      ...admin.recoveryCodes,
      ...admin.recoveryCodes.map(normalizeRecoveryCode),
    ];
    for (const secret of secrets) {
      expect(log).not.toContain(secret);
      expect(audit).not.toContain(secret);
    }
    // El TOTP son 6 dígitos: se busca como valor de un campo, no como subcadena suelta.
    expect(log).not.toMatch(new RegExp(`"${code}"`));
    expect(audit).not.toMatch(new RegExp(`"${code}"`));
  });
});
