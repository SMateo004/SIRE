import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createDatabase, type Database, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { type TokenScope } from '@sisrep/shared';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { ResetMfaError, resetMfa } from '../../cli/reset-mfa-core.js';
import { resetPassword as resetPasswordCli } from '../../cli/reset-password-core.js';
import { unlockUser } from '../../cli/unlock-user-core.js';
import { DEV_SEED, seedDev } from '../../cli/seed-dev.js';
import {
  base32Encode,
  generateTemporaryPassword,
  keyedHash,
  openSecret,
  otpauthUri,
  PasswordHasher,
} from '../../infra/crypto/index.js';
import { DATABASE } from '../../infra/database/index.js';
import { createLogger, PinoNestLogger } from '../../infra/logging/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { FrozenAttemptClock } from '../../testing/frozen-clock.js';
import { enrollMfa, secretFromUri, totpNow } from '../../testing/mfa-client.js';
import { REFRESH_COOKIE } from './index.js';
import { AuthPolicyService, DEFAULT_AUTH_POLICY } from './internal/auth-policy.js';
import { AttemptClock } from './internal/credential-attempts.js';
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
    const { ip, accessToken, ...user } = await adminAfterTemporaryPassword();
    return { ...user, ...(await enrollMfa(app, accessToken, ip)) };
  }
  // Emite una contraseña temporal, la cambia por PASSWORD y devuelve la sesión que abre el cambio.
  async function changeTemporaryPassword(user: { id: string; username: string }, ip: string) {
    const temporary = `temporal-${randomBytes(12).toString('base64url')}`;
    await q(
      `update app_user set password_hash = $2, status = 'PENDING_PASSWORD_CHANGE',
         password_expires_at = now() + interval '1 hour'
       where id = $1`,
      [user.id, await hasher.hash(temporary)],
    );
    const res = await post(
      '/api/v1/auth/login',
      null,
      { username: user.username, password: temporary },
      ip,
    );
    expect(res.json()).toMatchObject({ scope: 'password_change' });
    const changed = await post(
      '/api/v1/auth/password',
      res.json<{ accessToken: string }>().accessToken,
      { currentPassword: temporary, newPassword: PASSWORD },
      ip,
    );
    expect(changed.statusCode).toBe(200);
    return changed.json<{ accessToken: string; scope: TokenScope }>();
  }
  // ADMIN sin 2FA en la sesión que acaba de cambiar su contraseña temporal.
  async function adminAfterTemporaryPassword(ip = nextIp()) {
    const user = await createUser(adminRoleId);
    const { accessToken, scope } = await changeTemporaryPassword(user, ip);
    expect(scope).toBe('mfa_enroll');
    return { ...user, ip, accessToken };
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
  const agePasswordProof = (userId: string, seconds: number) =>
    q(
      `update auth_session set password_verified_at = now() - make_interval(secs => $2)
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
  // Reloj de ADR-023 y R-04: suelto es el de la base; detenido, el test avanza el tiempo a mano.
  const clock = new FrozenAttemptClock();
  async function withFrozenClock(body: (frozenAt: Date) => Promise<void>): Promise<void> {
    const [row] = await q<{ now: Date }>('select now() as now');
    clock.freeze(row!.now);
    try {
      await body(row!.now);
    } finally {
      clock.release();
    }
  }
  // Un TOTP de 6 dígitos que no es ninguno de los aceptados ahora (paso actual ± 1).
  const wrongTotp = (secret: Buffer) => {
    const valid = new Set([-1, 0, 1].map((o) => totpNow(secret, o)));
    let code: string;
    do code = randomBytes(4).readUInt32BE(0).toString().slice(-6).padStart(6, '0');
    while (valid.has(code));
    return code;
  };
  const wrongRecovery = () => formatRecoveryCode(generateTemporaryPassword(16));
  const wrongPassword = () => `mal-${randomBytes(6).toString('hex')}`;
  type Reply = Awaited<ReturnType<typeof post>>;
  const expectMfaThrottled = (res: Reply, retryAfter: number) => {
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: { code: 'LOGIN_THROTTLED' } });
    expect(Number(res.headers['retry-after'])).toBe(retryAfter);
  };
  const auditCount = async (action: string, entityId: string) =>
    Number(
      (
        await q<{ n: string }>(
          'select count(*) as n from audit_event where action = $1 and entity_id = $2',
          [action, entityId],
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
    })
      .overrideProvider(AttemptClock)
      .useValue(clock)
      .compile();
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
      const { ip, accessToken, ...admin } = await adminAfterTemporaryPassword();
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
      // Desde R-04 los códigos del 2FA van a mfa_attempt, no a login_attempt.
      const attempts = async () =>
        Number(
          (
            await q<{ n: string }>('select count(*) as n from mfa_attempt where user_id = $1', [
              admin.id,
            ])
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

    it('10. códigos de recuperación: 6 incorrectos seguidos reciben 429; a la hora, entra el correcto', async () => {
      const admin = await enrolledAdmin();
      const ip = nextIp();
      await withFrozenClock(async () => {
        // 5 incorrectos en una sesión parcial: el 5.º, además, la agota (límite por sesión).
        let session = await login(admin.username, ip);
        for (let i = 1; i <= 5; i++) {
          const res = await verify(session.accessToken, { recoveryCode: wrongRecovery() }, ip);
          expect(res.statusCode).toBe(401);
          expect(res.json()).toMatchObject({
            error: { code: i < 5 ? 'MFA_FAILED' : 'MFA_ATTEMPTS_EXCEEDED' },
          });
        }
        // El 6.º, en otra sesión: 5 fallos en la última hora, espera hasta que el 1.º la cumpla.
        session = await login(admin.username, ip);
        expectMfaThrottled(
          await verify(session.accessToken, { recoveryCode: wrongRecovery() }, ip),
          3600,
        );
        // También el correcto espera: el límite no mira si el código es válido.
        expectMfaThrottled(
          await verify(session.accessToken, { recoveryCode: admin.recoveryCodes[0]! }, ip),
          3600,
        );
        clock.advance(3600 * 1000);
        const ok = await verify(session.accessToken, { recoveryCode: admin.recoveryCodes[0]! }, ip);
        expect(ok.statusCode).toBe(200);
        expect(ok.json()).toMatchObject({ scope: 'full' });
      });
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

  describe('contador del 2FA aparte de la contraseña (R-04)', () => {
    // Fallos sembrados en la base, para llegar a los escalones sin decenas de requests. Cuentan
    // igual que los de la API si quedan después del último acierto.
    const seedFailures = (userId: string, kind: 'TOTP' | 'RECOVERY_CODE', n: number, at: Date) =>
      q(
        `insert into mfa_attempt (organization_id, user_id, purpose, kind, success, reason, occurred_at)
         select $1, $2, 'LOGIN', $3, false, 'FAILED', $4::timestamptz
         from generate_series(1, $5)`,
        [orgId, userId, kind, at, n],
      );
    const plus = (at: Date, ms: number) => new Date(at.getTime() + ms);
    // unlock-user escribe con la hora real de la base; con el reloj del test detenido o adelantado,
    // su fila se lleva justo después del último intento, que es lo que pasaría en tiempo real.
    async function unlockNow(admin: { id: string; username: string }) {
      await unlockUser(conn.db, { username: admin.username });
      await q(
        `update mfa_attempt set occurred_at =
           (select max(occurred_at) from mfa_attempt where user_id = $1 and reason <> 'UNLOCKED')
             + interval '1 millisecond'
         where user_id = $1 and reason = 'UNLOCKED'`,
        [admin.id],
      );
    }

    // Fallos seguidos con un token: si llega un 429, avanza el reloj lo que pide Retry-After y
    // reintenta. Devuelve las esperas y la última respuesta.
    async function failCodes(token: string, secret: Buffer, ip: string | undefined, count: number) {
      const waits: number[] = [];
      let res: Reply | undefined;
      for (let i = 0; i < count; i++) {
        res = await verify(token, { code: wrongTotp(secret) }, ip);
        if (res.statusCode === 429) {
          const wait = Number(res.headers['retry-after']);
          waits.push(wait);
          clock.advance(wait * 1000);
          res = await verify(token, { code: wrongTotp(secret) }, ip);
        }
        expect(res.statusCode).toBe(401);
      }
      return { waits, last: res! };
    }

    it('20. el ciclo "login, 5 códigos malos, otro login" acumula la espera y termina en 429', async () => {
      const admin = await enrolledAdmin();
      // Una IP distinta en cada request: el contador del 2FA es por usuario, y así el rate limit de
      // ráfagas por IP (20 en 10 s, otro control) no se mezcla con lo que mide el test.
      const ip = undefined;
      await withFrozenClock(async () => {
        // Primera sesión parcial: 5 códigos malos; desde el 3.er fallo, 1 y 2 s de espera.
        let session = await login(admin.username, ip);
        expect(session.scope).toBe('mfa_verify');
        const first = await failCodes(session.accessToken, admin.secret, ip, 5);
        expect(first.waits).toEqual([1, 2]);
        // El 5.º agota la sesión parcial: queda revocada y ni el código correcto sirve con ese token.
        expect(first.last.json()).toMatchObject({ error: { code: 'MFA_ATTEMPTS_EXCEEDED' } });
        await forgetLastStep(admin.id);
        expect(
          (await verify(session.accessToken, { code: totpNow(admin.secret) }, ip)).statusCode,
        ).toBe(401);
        expect(
          await q(
            `select 1 from auth_session where user_id = $1 and revoked_reason = 'MFA_ATTEMPTS'`,
            [admin.id],
          ),
        ).toHaveLength(1);

        // Otro login con la contraseña no reinicia el contador del 2FA: con 5 fallos, 4 s.
        session = await login(admin.username, ip);
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }, ip),
          4,
        );
        await failCodes(session.accessToken, admin.secret, ip, 5);

        // Tercer login: 10 fallos acumulados, la espera está en el tope de 60 s.
        session = await login(admin.username, ip);
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }, ip),
          60,
        );

        // Cada fallo dejó auth.mfa_failed; a los 10, la alerta.
        expect(await auditCount('auth.mfa_failed', admin.id)).toBe(10);
        expect(await auditCount('auth.mfa_suspicious_attempts', admin.id)).toBe(1);

        // Pasado el tiempo, el código correcto entra y reinicia el contador: un fallo no espera.
        clock.advance(60_000);
        await forgetLastStep(admin.id);
        expect(
          (await verify(session.accessToken, { code: totpNow(admin.secret) }, ip)).statusCode,
        ).toBe(200);
        session = await login(admin.username, ip);
        expect(
          (await verify(session.accessToken, { code: wrongTotp(admin.secret) }, ip)).statusCode,
        ).toBe(401);
      });
    });

    it('21. un login parcial no hace conocida la IP ni reinicia el contador de contraseña', async () => {
      const admin = await enrolledAdmin();
      const partialIp = nextIp();
      const wrong = { username: admin.username, password: wrongPassword() };
      const right = { username: admin.username, password: PASSWORD };
      await withFrozenClock(async () => {
        // 4 fallos de contraseña, bajo el umbral de 5 de la cuenta…
        for (let i = 0; i < 4; i++) {
          expect((await post('/api/v1/auth/login', null, wrong)).statusCode).toBe(401);
        }
        // …un login correcto que se queda en mfa_verify…
        expect((await login(admin.username, partialIp)).scope).toBe('mfa_verify');
        expect(
          await q('select reason, success from login_attempt where user_id = $1 and ip = $2', [
            admin.id,
            partialIp,
          ]),
        ).toEqual([{ reason: 'PARTIAL', success: true }]);
        // …no reinicia el contador: un fallo más llega al umbral y el siguiente espera…
        expect((await post('/api/v1/auth/login', null, wrong)).statusCode).toBe(401);
        expect((await post('/api/v1/auth/login', null, right)).statusCode).toBe(429);
        // …y la IP del login parcial no quedó conocida: desde ella también espera.
        expect((await post('/api/v1/auth/login', null, right, partialIp)).statusCode).toBe(429);
      });
    });

    it('22. la IP de un login completo (con 2FA) sigue conocida y exenta del retraso por cuenta', async () => {
      const homeIp = nextIp();
      // Cambio de temporal y enrolamiento desde homeIp: es el login completo.
      const { accessToken, ...admin } = await adminAfterTemporaryPassword(homeIp);
      const enrolled = await enrollMfa(app, accessToken, homeIp);
      const wrong = { username: admin.username, password: wrongPassword() };
      await withFrozenClock(async () => {
        for (let i = 0; i < 6; i++) await post('/api/v1/auth/login', null, wrong);
        // Desde una IP desconocida, la cuenta espera…
        expect(
          (await post('/api/v1/auth/login', null, { username: admin.username, password: PASSWORD }))
            .statusCode,
        ).toBe(429);
        // …desde la conocida, no, y el login se completa con el TOTP.
        const home = await login(admin.username, homeIp);
        await forgetLastStep(admin.id);
        expect(
          (await verify(home.accessToken, { code: totpNow(enrolled.secret) }, homeIp)).statusCode,
        ).toBe(200);
      });
    });

    it('23. unlock-user reinicia los dos contadores del 2FA (TOTP y códigos de recuperación)', async () => {
      const admin = await enrolledAdmin();
      const ip = nextIp();
      await withFrozenClock(async (frozenAt) => {
        const session = await login(admin.username, ip);
        // TOTP: 3 fallos, el siguiente espera 1 s.
        await failCodes(session.accessToken, admin.secret, ip, 3);
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }, ip),
          1,
        );
        // Recuperación: 5 fallos en la última hora, el siguiente espera.
        await seedFailures(admin.id, 'RECOVERY_CODE', 5, frozenAt);
        expectMfaThrottled(
          await verify(session.accessToken, { recoveryCode: wrongRecovery() }, ip),
          3600,
        );
        await unlockNow(admin);
        expect(
          await q(
            `select reason, success from mfa_attempt where user_id = $1 and purpose = 'UNLOCK'`,
            [admin.id],
          ),
        ).toEqual([{ reason: 'UNLOCKED', success: true }]);
        // Sin avanzar el reloj, ninguno de los dos espera: un código de recuperación incorrecto da
        // 401 (no 429) y el TOTP correcto entra.
        expect(
          (await verify(session.accessToken, { recoveryCode: wrongRecovery() }, ip)).statusCode,
        ).toBe(401);
        await forgetLastStep(admin.id);
        expect(
          (await verify(session.accessToken, { code: totpNow(admin.secret) }, ip)).statusCode,
        ).toBe(200);
      });
    });

    it('24. paso reciente y regeneración cuentan en el contador del TOTP; los códigos de recuperación, en el suyo', async () => {
      const admin = await enrolledAdmin();
      const ip = nextIp();
      await withFrozenClock(async () => {
        // Un fallo del paso reciente y uno de la regeneración, con la sesión full…
        expect((await stepUp(admin.token, wrongTotp(admin.secret), ip)).statusCode).toBe(401);
        const regen = await post(
          '/api/v1/auth/mfa/recovery-codes',
          admin.token,
          { code: wrongTotp(admin.secret) },
          ip,
        );
        expect(regen.statusCode).toBe(401);
        // …y uno con código de recuperación en un login, que no suma al TOTP: el 3.er TOTP malo
        // todavía no espera…
        const session = await login(admin.username, ip);
        expect(
          (await verify(session.accessToken, { recoveryCode: wrongRecovery() }, ip)).statusCode,
        ).toBe(401);
        expect(
          (await verify(session.accessToken, { code: wrongTotp(admin.secret) }, ip)).statusCode,
        ).toBe(401);
        // …y con 3 fallos de TOTP el siguiente TOTP espera 1 s; el código de recuperación, no.
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }, ip),
          1,
        );
        const failed = await q<{ purpose: string; kind: string }>(
          `select purpose, kind from mfa_attempt where user_id = $1 and reason = 'FAILED'`,
          [admin.id],
        );
        expect(failed).toHaveLength(4);
        expect(failed).toEqual(
          expect.arrayContaining([
            { purpose: 'STEP_UP', kind: 'TOTP' },
            { purpose: 'REGENERATE', kind: 'TOTP' },
            { purpose: 'LOGIN', kind: 'RECOVERY_CODE' },
            { purpose: 'LOGIN', kind: 'TOTP' },
          ]),
        );
        expect(
          (await verify(session.accessToken, { recoveryCode: admin.recoveryCodes[0]! }, ip))
            .statusCode,
        ).toBe(200);
        // Ninguno pasó por el contador de contraseña.
        expect(
          await q('select 1 from login_attempt where user_id = $1 and not success', [admin.id]),
        ).toHaveLength(0);
      });
    });

    it('25. tope escalonado: con 20 fallos acumulados, 15 min; con 50, 1 h; unlock-user lo reinicia; desde el umbral, log de errores', async () => {
      const logStart = logLines.length;
      let admin!: Awaited<ReturnType<typeof enrolledAdmin>>;
      await withFrozenClock(async (frozenAt) => {
        // Con el reloj detenido, el acierto del enrolamiento queda en frozenAt.
        admin = await enrolledAdmin();
        // Fallos sembrados justo después del enrolamiento (el último acierto). El contador del TOTP
        // no tiene ventana: cuentan igual.
        await seedFailures(admin.id, 'TOTP', 19, plus(frozenAt, 1000));
        // Dos horas después, la espera exponencial de esos 19 ya se cumplió.
        clock.advance(2 * 3600 * 1000);
        const session = await login(admin.username);
        // El 20.º fallo…
        expect(
          (await verify(session.accessToken, { code: wrongTotp(admin.secret) })).statusCode,
        ).toBe(401);
        // …lleva la espera a 15 min.
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }),
          15 * 60,
        );
        clock.advance(15 * 60 * 1000 - 1000);
        expectMfaThrottled(await verify(session.accessToken, { code: totpNow(admin.secret) }), 1);
        clock.advance(1000);
        expect(
          (await verify(session.accessToken, { code: wrongTotp(admin.secret) })).statusCode,
        ).toBe(401);
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }),
          15 * 60,
        );

        // 21 + 28 = 49; el 50.º lleva la espera a 1 h.
        await seedFailures(admin.id, 'TOTP', 28, plus(frozenAt, 1000));
        clock.advance(15 * 60 * 1000);
        expect(
          (await verify(session.accessToken, { code: wrongTotp(admin.secret) })).statusCode,
        ).toBe(401);
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }),
          60 * 60,
        );
        // Un login por contraseña no lo reinicia.
        const other = await login(admin.username);
        expectMfaThrottled(
          await verify(other.accessToken, { code: totpNow(admin.secret) }),
          60 * 60,
        );

        // unlock-user reinicia todo: el código correcto entra sin esperar.
        await unlockNow(admin);
        await forgetLastStep(admin.id);
        expect((await verify(other.accessToken, { code: totpNow(admin.secret) })).statusCode).toBe(
          200,
        );
      });

      // Cada fallo desde el umbral de alerta (10) quedó en el log de errores, sin datos sensibles.
      const entries = logLines
        .slice(logStart)
        .flatMap((line) => line.split('\n'))
        .filter((line) => line.includes('auth.mfa_failures_accumulated'))
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(entries.map((e) => e.failedCount)).toEqual([20, 21, 50]);
      for (const entry of entries) {
        expect(entry).toMatchObject({ level: 50, userId: admin.id, admin: true, kind: 'TOTP' });
      }
      expect(entries.at(-1)).toMatchObject({ retryAfterSeconds: 3600 });
      const text = JSON.stringify(entries);
      expect(text).not.toContain(admin.username);
      expect(text).not.toMatch(/"(code|ip|recoveryCode)"/);
    });

    it('26. con el TOTP en espera de 1 hora, un código de recuperación correcto entra y reinicia los dos contadores', async () => {
      await withFrozenClock(async (frozenAt) => {
        const admin = await enrolledAdmin();
        // 50 fallos de TOTP y 4 de recuperación después del enrolamiento.
        await seedFailures(admin.id, 'TOTP', 50, plus(frozenAt, 1000));
        await seedFailures(admin.id, 'RECOVERY_CODE', 4, plus(frozenAt, 1000));
        clock.advance(1000);
        let session = await login(admin.username);
        expectMfaThrottled(
          await verify(session.accessToken, { code: totpNow(admin.secret) }),
          60 * 60,
        );
        const ok = await verify(session.accessToken, { recoveryCode: admin.recoveryCodes[0]! });
        expect(ok.statusCode).toBe(200);
        expect(ok.json()).toMatchObject({ scope: 'full' });
        // Los dos contadores quedaron en cero: un TOTP malo no espera, y dos códigos de recuperación
        // malos tampoco (sin el reinicio, el 2.º sería el 6.º de la hora y daría 429).
        session = await login(admin.username);
        expect(
          (await verify(session.accessToken, { code: wrongTotp(admin.secret) })).statusCode,
        ).toBe(401);
        for (let i = 0; i < 2; i++) {
          expect(
            (await verify(session.accessToken, { recoveryCode: wrongRecovery() })).statusCode,
          ).toBe(401);
        }
      });
    });

    it('27. un atacante que renueva el tope del TOTP no impide entrar con un código de recuperación válido', async () => {
      await withFrozenClock(async (frozenAt) => {
        const admin = await enrolledAdmin();
        await seedFailures(admin.id, 'TOTP', 49, plus(frozenAt, 1000));
        clock.advance(2 * 3600 * 1000);
        // El atacante tiene la contraseña: cada hora prueba un TOTP y renueva la espera de 1 h.
        const attacker = await login(admin.username);
        for (let hour = 0; hour < 3; hour++) {
          expect(
            (await verify(attacker.accessToken, { code: wrongTotp(admin.secret) })).statusCode,
          ).toBe(401);
          expectMfaThrottled(
            await verify(attacker.accessToken, { code: wrongTotp(admin.secret) }),
            60 * 60,
          );
          clock.advance(60 * 60 * 1000);
        }
        // Justo después de otra renovación (en otra sesión: la primera ya usó 3 de sus 5), el dueño
        // no puede usar su TOTP…
        const again = await login(admin.username);
        expect(
          (await verify(again.accessToken, { code: wrongTotp(admin.secret) })).statusCode,
        ).toBe(401);
        clock.advance(5000);
        const owner = await login(admin.username);
        expectMfaThrottled(
          await verify(owner.accessToken, { code: totpNow(admin.secret) }),
          60 * 60 - 5,
        );
        // …pero entra con un código de recuperación.
        const ok = await verify(owner.accessToken, { recoveryCode: admin.recoveryCodes[0]! });
        expect(ok.statusCode).toBe(200);
        expect(ok.json()).toMatchObject({ scope: 'full' });
      });
    });

    it('52. el límite de 5 códigos por sesión también vale en mfa_enroll', async () => {
      const { ip, accessToken, ...admin } = await adminAfterTemporaryPassword();
      const started = await post('/api/v1/auth/mfa/enroll', accessToken, undefined, ip);
      expect(started.statusCode).toBe(200);
      const secret = secretFromUri(started.json<{ otpauthUri: string }>().otpauthUri);
      const confirm = (code: string) =>
        post('/api/v1/auth/mfa/enroll/confirm', accessToken, { code }, ip);
      await withFrozenClock(async () => {
        for (let i = 1; i <= 5; i++) {
          let res = await confirm(wrongTotp(secret));
          if (res.statusCode === 429) {
            clock.advance(Number(res.headers['retry-after']) * 1000);
            res = await confirm(wrongTotp(secret));
          }
          expect(res.statusCode).toBe(401);
          expect(res.json()).toMatchObject({
            error: { code: i < 5 ? 'MFA_FAILED' : 'MFA_ATTEMPTS_EXCEEDED' },
          });
        }
        // El 5.º revocó la sesión: ni el código correcto sirve con ese token.
        expect((await confirm(totpNow(secret))).statusCode).toBe(401);
      });
      expect(
        await q(
          `select 1 from auth_session where user_id = $1 and revoked_reason = 'MFA_ATTEMPTS'`,
          [admin.id],
        ),
      ).toHaveLength(1);
    });

    it('53. el límite de 5 códigos por sesión suma TOTP y códigos de recuperación', async () => {
      const admin = await enrolledAdmin();
      const ip = nextIp();
      const session = await login(admin.username, ip);
      const wrongCodes = [
        { code: wrongTotp(admin.secret) },
        { recoveryCode: wrongRecovery() },
        { code: wrongTotp(admin.secret) },
        { recoveryCode: wrongRecovery() },
        { recoveryCode: wrongRecovery() },
      ];
      for (const [i, body] of wrongCodes.entries()) {
        const res = await verify(session.accessToken, body, ip);
        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({
          error: { code: i < 4 ? 'MFA_FAILED' : 'MFA_ATTEMPTS_EXCEEDED' },
        });
      }
      await forgetLastStep(admin.id);
      expect(
        (await verify(session.accessToken, { code: totpNow(admin.secret) }, ip)).statusCode,
      ).toBe(401);
    });

    // Sin pasar por fail(): lo que queda si 5 intentos siguen en curso o un proceso murió a la mitad.
    it('54. con 5 intentos sin resolver en la sesión, ni el código correcto se verifica', async () => {
      const admin = await enrolledAdmin();
      const ip = nextIp();
      const session = await login(admin.username, ip);
      const [row] = await q<{ id: string }>(
        `select id from auth_session where user_id = $1 and revoked_at is null order by created_at desc limit 1`,
        [admin.id],
      );
      await q(
        `insert into mfa_attempt (organization_id, user_id, session_id, purpose, kind, success, reason, occurred_at)
         select $1, $2, $3, 'LOGIN', 'TOTP', false, 'PENDING', now() - interval '2 hours'
         from generate_series(1, 5)`,
        [orgId, admin.id, row!.id],
      );
      await forgetLastStep(admin.id);
      const res = await verify(session.accessToken, { code: totpNow(admin.secret) }, ip);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: { code: 'MFA_ATTEMPTS_EXCEEDED' } });
      expect(
        await q(`select 1 from auth_session where id = $1 and revoked_reason = 'MFA_ATTEMPTS'`, [
          row!.id,
        ]),
      ).toHaveLength(1);
    });
  });

  describe('los resets reinician los dos contadores del 2FA del usuario afectado (R-04)', () => {
    const seedFailures = (userId: string, kind: 'TOTP' | 'RECOVERY_CODE', n: number, at: Date) =>
      q(
        `insert into mfa_attempt (organization_id, user_id, purpose, kind, success, reason, occurred_at)
         select $1, $2, 'LOGIN', $3, false, 'FAILED', $4::timestamptz
         from generate_series(1, $5)`,
        [orgId, userId, kind, at, n],
      );
    // Deja los dos contadores en espera: 50 fallos de TOTP (1 h) y 5 de recuperación (5 por hora).
    // Con la hora de la base, después del último acierto (el enrolamiento) y antes del reset.
    async function lockBothCounters(userId: string) {
      const [row] = await q<{ now: Date }>('select now() as now');
      await seedFailures(userId, 'TOTP', 50, row!.now);
      await seedFailures(userId, 'RECOVERY_CODE', 5, row!.now);
      expect(await counters(userId)).toEqual({ totp: 50, recovery: 5 });
    }
    // Fallos de cada contador desde el último acierto o reinicio, como los cuenta MfaAttempts.
    async function counters(userId: string) {
      const [row] = await q<{ totp: string; recovery: string }>(
        `select count(*) filter (where kind = 'TOTP') as totp,
                count(*) filter (where kind = 'RECOVERY_CODE') as recovery
         from mfa_attempt
         where user_id = $1 and not success
           and occurred_at > (select coalesce(max(occurred_at), '-infinity'::timestamptz)
                              from mfa_attempt where user_id = $1 and success)`,
        [userId],
      );
      return { totp: Number(row!.totp), recovery: Number(row!.recovery) };
    }
    const resetRows = (userId: string) =>
      q<{ purpose: string; reason: string }>(
        `select purpose, reason from mfa_attempt where user_id = $1 and success
           and purpose not in ('LOGIN', 'ENROLL', 'STEP_UP', 'REGENERATE') order by occurred_at`,
        [userId],
      );
    const newPassword = () => `Nueva-${randomBytes(12).toString('base64url')}`;
    // Primer ingreso tras un reset de contraseña: la temporal da password_change y el cambio abre
    // una sesión con el alcance que corresponda.
    async function firstLoginAfterReset(username: string, temporaryPassword: string) {
      const ip = nextIp();
      const res = await post(
        '/api/v1/auth/login',
        null,
        { username, password: temporaryPassword },
        ip,
      );
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ scope: 'password_change' });
      const changed = await post(
        '/api/v1/auth/password',
        res.json<{ accessToken: string }>().accessToken,
        { currentPassword: temporaryPassword, newPassword: newPassword() },
        ip,
      );
      expect(changed.statusCode).toBe(200);
      return { ip, ...changed.json<{ accessToken: string; scope: TokenScope }>() };
    }

    it('28. reset de contraseña (API y comando reset-password)', async () => {
      const actor = await enrolledAdmin();
      const target = await enrolledAdmin();

      await lockBothCounters(target.id);
      const res = await resetPassword(actor.token, target.id);
      expect(res.statusCode).toBe(200);
      expect(await counters(target.id)).toEqual({ totp: 0, recovery: 0 });
      // Tras cambiar la temporal, su TOTP entra sin esperar.
      const session = await firstLoginAfterReset(
        target.username,
        res.json<{ temporaryPassword: string }>().temporaryPassword,
      );
      expect(session.scope).toBe('mfa_verify');
      await forgetLastStep(target.id);
      expect(
        (await verify(session.accessToken, { code: totpNow(target.secret) }, session.ip))
          .statusCode,
      ).toBe(200);

      await lockBothCounters(target.id);
      await resetPasswordCli(conn.db, { username: target.username }, hasher);
      expect(await counters(target.id)).toEqual({ totp: 0, recovery: 0 });
      expect(await resetRows(target.id)).toEqual([
        { purpose: 'PASSWORD_RESET', reason: 'RESET' },
        { purpose: 'PASSWORD_RESET', reason: 'RESET' },
      ]);
    });

    it('29. reset del 2FA (API mfa-reset y comando reset-mfa)', async () => {
      const actor = await enrolledAdmin();
      const target = await enrolledAdmin();

      await lockBothCounters(target.id);
      expect((await resetMfaOf(actor.token, target.id)).statusCode).toBe(204);
      expect(await counters(target.id)).toEqual({ totp: 0, recovery: 0 });
      // El nuevo enrolamiento no espera: su TOTP de confirmación va por el contador en cero.
      const ip = nextIp();
      const session = await login(target.username, ip);
      expect(session.scope).toBe('mfa_enroll');
      // Sin contraseña temporal no puede enrolar (ADR-031): el reset del 2FA solo no alcanza.
      const denied = await post('/api/v1/auth/mfa/enroll', session.accessToken, undefined, ip);
      expect(denied.json()).toMatchObject({ error: { code: 'ENROLL_SESSION_REQUIRED' } });
      const { accessToken } = await changeTemporaryPassword(target, ip);
      const enrolled = await enrollMfa(app, accessToken, ip);

      await lockBothCounters(target.id);
      await resetMfa(conn.db, { username: target.username });
      expect(await counters(target.id)).toEqual({ totp: 0, recovery: 0 });
      expect(await resetRows(target.id)).toEqual([
        { purpose: 'MFA_RESET', reason: 'RESET' },
        { purpose: 'MFA_RESET', reason: 'RESET' },
      ]);
      expect(enrolled.recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT);
    });

    it('30. unlock-user', async () => {
      const target = await enrolledAdmin();
      await lockBothCounters(target.id);
      await unlockUser(conn.db, { username: target.username });
      expect(await counters(target.id)).toEqual({ totp: 0, recovery: 0 });
      expect(await resetRows(target.id)).toEqual([{ purpose: 'UNLOCK', reason: 'UNLOCKED' }]);
    });

    it('31. un ADMIN con paso reciente resetea contraseña y 2FA de otro ADMIN sin el servidor; este entra tras cambiar la contraseña y enrolar', async () => {
      const first = await enrolledAdmin();
      const second = await enrolledAdmin();
      // El segundo está bloqueado: los dos contadores del 2FA en espera.
      await lockBothCounters(second.id);
      // El token de first viene de su enrolamiento: vale como paso reciente.
      const pwd = await resetPassword(first.token, second.id);
      expect(pwd.statusCode).toBe(200);
      expect((await resetMfaOf(first.token, second.id)).statusCode).toBe(204);
      expect(await activeSessions(second.id)).toBe(0);

      // second: temporal → cambio de contraseña → enrolamiento nuevo → sesión full.
      const session = await firstLoginAfterReset(
        second.username,
        pwd.json<{ temporaryPassword: string }>().temporaryPassword,
      );
      expect(session.scope).toBe('mfa_enroll');
      const enrolled = await enrollMfa(app, session.accessToken, session.ip);
      const me = await get('/api/v1/auth/me', enrolled.token);
      expect(me.statusCode).toBe(200);
      expect(enrolled.secret.equals(second.secret)).toBe(false);

      // Cada paso quedó auditado con first como actor.
      for (const action of ['auth.password_reset', 'mfa.reset']) {
        expect(await auditOf(action, second.id)).toEqual([
          expect.objectContaining({ actor_user_id: first.id }),
        ]);
      }
      // Uno del enrolamiento inicial por la temporal y otro de este reset.
      expect(await auditCount('auth.password_changed', second.id)).toBe(2);
      expect(await auditCount('mfa.enrolled', second.id)).toBe(2);
    });
  });

  it('32. el login completo con 2FA reinicia failed_login_count y la espera; el acierto parcial no', async () => {
    const admin = await enrolledAdmin();
    const ip = nextIp();
    const failedCount = async () =>
      (
        await q<{ failed_login_count: number }>(
          'select failed_login_count from app_user where id = $1',
          [admin.id],
        )
      )[0]!.failed_login_count;
    const failPassword = async (times: number) => {
      for (let i = 0; i < times; i++) {
        const res = await post('/api/v1/auth/login', null, {
          username: admin.username,
          password: wrongPassword(),
        });
        expect(res.statusCode).toBe(401);
      }
    };
    await withFrozenClock(async () => {
      await failPassword(4);
      expect(await failedCount()).toBe(4);
      clock.advance(1000);
      const session = await login(admin.username, ip);
      expect(session.scope).toBe('mfa_verify');
      expect(await failedCount()).toBe(4);
      clock.advance(1000);
      await forgetLastStep(admin.id);
      expect(
        (await verify(session.accessToken, { code: totpNow(admin.secret) }, ip)).statusCode,
      ).toBe(200);
      expect(await failedCount()).toBe(0);
      expect(
        await q('select reason from login_attempt where user_id = $1 and ip = $2 and success', [
          admin.id,
          ip,
        ]),
      ).toEqual(expect.arrayContaining([{ reason: 'SUCCESS' }]));
      // Sin el reinicio, serían 8 fallos y este login esperaría.
      clock.advance(1000);
      await failPassword(4);
      expect((await login(admin.username)).scope).toBe('mfa_verify');
    });
  });

  // Cuatro fallos de contraseña y un acierto que no termina de entrar: queda PARTIAL y no reinicia.
  async function expectPartialLogin(
    user: { id: string; username: string },
    scope: 'mfa_verify' | 'mfa_enroll',
  ) {
    const ip = nextIp();
    await withFrozenClock(async () => {
      for (let i = 0; i < 4; i++) {
        const res = await post('/api/v1/auth/login', null, {
          username: user.username,
          password: wrongPassword(),
        });
        expect(res.statusCode).toBe(401);
      }
      clock.advance(1000);
      expect((await login(user.username, ip)).scope).toBe(scope);
      expect(
        await q('select reason, success from login_attempt where user_id = $1 and ip = $2', [
          user.id,
          ip,
        ]),
      ).toEqual([{ reason: 'PARTIAL', success: true }]);
      const [row] = await q<{ failed_login_count: number }>(
        'select failed_login_count from app_user where id = $1',
        [user.id],
      );
      expect(row!.failed_login_count).toBe(4);
    });
  }

  it('33. sin ser ADMIN, con 2FA por verificar: el acierto de la contraseña es parcial', async () => {
    const user = await enrolledAdmin();
    await q('delete from user_role_assignment where user_id = $1', [user.id]);
    await expectPartialLogin(user, 'mfa_verify');
  });

  it('34. ADMIN sin enrolar: el acierto de la contraseña es parcial', async () => {
    const admin = await createUser(adminRoleId);
    await expectPartialLogin(admin, 'mfa_enroll');
  });

  describe('quién puede enrolar el 2FA (ADR-031)', () => {
    const startEnroll = (token: string) => post('/api/v1/auth/mfa/enroll', token);
    const confirmEnroll = (token: string, code: string) =>
      post('/api/v1/auth/mfa/enroll/confirm', token, { code });
    const reauth = (token: string, currentPassword: string) =>
      post('/api/v1/auth/reauth', token, { currentPassword });
    const secretOf = (res: Reply) => secretFromUri(res.json<{ otpauthUri: string }>().otpauthUri);
    const mfaRows = (userId: string) => q('select 1 from user_mfa where user_id = $1', [userId]);
    const attempts = (userId: string) =>
      q('select 1 from mfa_attempt where user_id = $1', [userId]);
    const expectCode = (res: Reply, status: number, code: string) => {
      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ error: { code } });
    };
    const fullUser = async () => {
      const user = await createUser();
      const { accessToken, scope } = await login(user.username);
      expect(scope).toBe('full');
      return { ...user, accessToken };
    };
    // Sesión full de un ADMIN sin 2FA: no sale de un login, pero la regla no depende del alcance.
    const fullAdminWithoutMfa = async () => {
      const user = await fullUser();
      await q(
        'insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, null)',
        [user.id, adminRoleId],
      );
      return user;
    };

    describe('no ADMIN con sesión full: contraseña de los últimos 5 minutos', () => {
      it('35. pasados los 5 minutos, enroll da 403 y no escribe nada', async () => {
        const user = await fullUser();
        await agePasswordProof(user.id, 301);
        expectCode(await startEnroll(user.accessToken), 403, 'REAUTH_REQUIRED');
        expect(await mfaRows(user.id)).toEqual([]);
      });

      it('36. dentro de los 5 minutos, enroll funciona', async () => {
        const user = await fullUser();
        await agePasswordProof(user.id, 290);
        expect((await startEnroll(user.accessToken)).statusCode).toBe(200);
      });

      it('37. confirmar no vuelve a pedir la contraseña', async () => {
        const user = await fullUser();
        const started = await startEnroll(user.accessToken);
        expect(started.statusCode).toBe(200);
        await agePasswordProof(user.id, 301);
        const confirmed = await confirmEnroll(user.accessToken, totpNow(secretOf(started)));
        expect(confirmed.statusCode).toBe(200);
      });

      it('38. con la contraseña se renueva el paso', async () => {
        const user = await fullUser();
        await agePasswordProof(user.id, 301);
        expect((await reauth(user.accessToken, PASSWORD)).statusCode).toBe(204);
        expect((await startEnroll(user.accessToken)).statusCode).toBe(200);
      });

      it('39. una contraseña incorrecta no renueva y cuenta como intento', async () => {
        const user = await fullUser();
        await agePasswordProof(user.id, 301);
        expect((await reauth(user.accessToken, wrongPassword())).statusCode).toBe(401);
        expect(
          await q(`select 1 from login_attempt where user_id = $1 and reason = 'BAD_CREDENTIALS'`, [
            user.id,
          ]),
        ).toHaveLength(1);
        expect((await startEnroll(user.accessToken)).statusCode).toBe(403);
      });

      it('40. un TOTP reciente no reemplaza a la contraseña', async () => {
        const user = await fullUser();
        await agePasswordProof(user.id, 301);
        await q('update auth_session set mfa_verified_at = now() where user_id = $1', [user.id]);
        expectCode(await startEnroll(user.accessToken), 403, 'REAUTH_REQUIRED');
      });

      it('41. el máximo de 5 minutos no se amplía con stepUpMinutes', async () => {
        const user = await fullUser();
        await agePasswordProof(user.id, 301);
        const spy = vi
          .spyOn(app.get(AuthPolicyService, { strict: false }), 'get')
          .mockResolvedValue({ ...DEFAULT_AUTH_POLICY, stepUpMinutes: 60 });
        try {
          expectCode(await startEnroll(user.accessToken), 403, 'REAUTH_REQUIRED');
        } finally {
          spy.mockRestore();
        }
      });

      it('42. la contraseña no reemplaza al TOTP en las acciones con paso reciente', async () => {
        const admin = await enrolledAdmin();
        await ageStepUp(admin.id, 301);
        expect((await reauth(admin.token, PASSWORD)).statusCode).toBe(204);
        expectCode(
          await resetPassword(admin.token, (await createUser()).id),
          403,
          'STEP_UP_REQUIRED',
        );
      });

      it('43. reauth solo admite el alcance full', async () => {
        const enrolled = await enrolledAdmin();
        const verifying = await login(enrolled.username);
        expect(verifying.scope).toBe('mfa_verify');
        expect((await reauth(verifying.accessToken, PASSWORD)).statusCode).toBe(403);
        const { accessToken } = await adminAfterTemporaryPassword();
        expect((await reauth(accessToken, PASSWORD)).statusCode).toBe(403);
      });
    });

    describe('ADMIN sin enrolar: solo la sesión que cambió la contraseña temporal (opción C)', () => {
      it('44. con la contraseña correcta y un login nuevo, enroll da 403 y no escribe nada', async () => {
        const admin = await createUser(adminRoleId);
        const { accessToken, scope } = await login(admin.username);
        expect(scope).toBe('mfa_enroll');
        expectCode(await startEnroll(accessToken), 403, 'ENROLL_SESSION_REQUIRED');
        expect(await mfaRows(admin.id)).toEqual([]);
      });

      it('45. otra sesión no confirma el enrolamiento, y no gasta intentos', async () => {
        const { accessToken, ...admin } = await adminAfterTemporaryPassword();
        const started = await startEnroll(accessToken);
        expect(started.statusCode).toBe(200);
        const other = await login(admin.username);
        expect(other.scope).toBe('mfa_enroll');
        expectCode(
          await confirmEnroll(other.accessToken, totpNow(secretOf(started))),
          403,
          'ENROLL_SESSION_REQUIRED',
        );
        expect(await attempts(admin.id)).toEqual([]);
      });

      it('46. la sesión del cambio de temporal enrola; un login posterior, no', async () => {
        const { accessToken, ...admin } = await adminAfterTemporaryPassword();
        const other = await login(admin.username);
        expectCode(await startEnroll(other.accessToken), 403, 'ENROLL_SESSION_REQUIRED');
        const started = await startEnroll(accessToken);
        expect(started.statusCode).toBe(200);
        const confirmed = await confirmEnroll(accessToken, totpNow(secretOf(started)));
        expect(confirmed.statusCode).toBe(200);
      });

      it('47. una sesión full de ADMIN sin enrolar tampoco, aunque la contraseña sea reciente', async () => {
        const admin = await fullAdminWithoutMfa();
        expectCode(await startEnroll(admin.accessToken), 403, 'ENROLL_SESSION_REQUIRED');
        expect(await mfaRows(admin.id)).toEqual([]);
      });

      it('48. cambiar una contraseña que no era temporal no habilita el enrolamiento', async () => {
        const admin = await fullAdminWithoutMfa();
        const changed = await post('/api/v1/auth/password', admin.accessToken, {
          currentPassword: PASSWORD,
          newPassword: `Nueva-${randomBytes(12).toString('base64url')}`,
        });
        expect(changed.statusCode).toBe(200);
        const { accessToken, scope } = changed.json<{ accessToken: string; scope: TokenScope }>();
        expect(scope).toBe('mfa_enroll');
        expectCode(await startEnroll(accessToken), 403, 'ENROLL_SESSION_REQUIRED');
      });
    });
  });

  describe('confirmar solo vale para el secreto que emitió esa sesión (ADR-031)', () => {
    const startEnroll = (token: string) => post('/api/v1/auth/mfa/enroll', token);
    const confirmEnroll = (token: string, code: string) =>
      post('/api/v1/auth/mfa/enroll/confirm', token, { code });
    const secretOf = (res: Reply) => secretFromUri(res.json<{ otpauthUri: string }>().otpauthUri);
    const stored = async (userId: string) => {
      const [row] = await q<{ totp_secret_encrypted: Buffer; confirmed_at: Date | null }>(
        'select totp_secret_encrypted, confirmed_at from user_mfa where user_id = $1',
        [userId],
      );
      return {
        secret: openSecret(keys.encryption, row!.totp_secret_encrypted),
        confirmedAt: row!.confirmed_at,
      };
    };
    const expectMfaFailed = (res: Reply) => {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: { code: 'MFA_FAILED' } });
    };

    it('49. dos enroll simultáneos: solo confirma el secreto que quedó guardado', async () => {
      const { accessToken, ...admin } = await adminAfterTemporaryPassword();
      const [a, b] = await Promise.all([startEnroll(accessToken), startEnroll(accessToken)]);
      expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
      const { secret } = await stored(admin.id);
      const [winner, loser] = secret.equals(secretOf(a))
        ? [secretOf(a), secretOf(b)]
        : [secretOf(b), secretOf(a)];
      expect(winner.equals(secret)).toBe(true);
      expect(loser.equals(secret)).toBe(false);

      expectMfaFailed(await confirmEnroll(accessToken, totpNow(loser)));
      expect((await stored(admin.id)).confirmedAt).toBeNull();
      expect((await confirmEnroll(accessToken, totpNow(winner))).statusCode).toBe(200);
    });

    it('50. otra sesión del mismo usuario no confirma un secreto que no emitió', async () => {
      const user = await createUser();
      const first = await login(user.username);
      const second = await login(user.username);
      expect([first.scope, second.scope]).toEqual(['full', 'full']);
      const started = await startEnroll(first.accessToken);
      expect(started.statusCode).toBe(200);

      expectMfaFailed(await confirmEnroll(second.accessToken, totpNow(secretOf(started))));
      expect((await stored(user.id)).confirmedAt).toBeNull();
      expect((await confirmEnroll(first.accessToken, totpNow(secretOf(started)))).statusCode).toBe(
        200,
      );
    });

    it('51. un enroll entre la verificación y la confirmación hace fallar la confirmación', async () => {
      const { accessToken, ...admin } = await adminAfterTemporaryPassword();
      const first = await startEnroll(accessToken);
      const db = app.get<Database>(DATABASE, { strict: false });
      const original = db.transaction.bind(db);
      let calls = 0;
      let second: Reply | undefined;
      // 1.ª transacción: la reserva del turno. 2.ª: la confirmación, con el código ya verificado.
      const spy = vi
        .spyOn(db, 'transaction')
        .mockImplementation(async (...args: Parameters<typeof original>) => {
          if (++calls === 2) second = await startEnroll(accessToken);
          return original(...args);
        });
      let res: Reply;
      try {
        res = await confirmEnroll(accessToken, totpNow(secretOf(first)));
      } finally {
        spy.mockRestore();
      }
      expect(second?.statusCode).toBe(200);
      expectMfaFailed(res);
      const after = await stored(admin.id);
      expect(after.confirmedAt).toBeNull();
      expect(after.secret.equals(secretOf(second!))).toBe(true);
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
      // Como la muestra la web para escribirla a mano, en grupos de 4 (W-37).
      base32Encode(admin.secret)
        .match(/.{1,4}/g)!
        .join(' '),
      // La URI del QR, tal cual y codificada (W-37).
      otpauthUri(admin.secret, admin.username),
      encodeURIComponent(otpauthUri(admin.secret, admin.username)),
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
