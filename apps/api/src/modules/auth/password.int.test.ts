import 'reflect-metadata';
import { Controller, Get, Module, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { LOGIN_FAILED_MESSAGE, type TokenScope } from '@sisrep/shared';
import { randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { printTemporaryPassword, resetPassword } from '../../cli/reset-password-core.js';
import { DEV_SEED, seedDev } from '../../cli/seed-dev.js';
import { FrozenAttemptClock } from '../../testing/frozen-clock.js';
import { AttemptClock } from './internal/credential-attempts.js';
import { unlockUser } from '../../cli/unlock-user-core.js';
import { AuditService } from '../../infra/audit/index.js';
import { PasswordHasher } from '../../infra/crypto/index.js';
import { NO_INPUT, PUBLIC_ROUTE, Self } from '../../infra/http/index.js';
import { createLogger, PinoNestLogger } from '../../infra/logging/index.js';
import { routePath } from '../../infra/openapi/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { enrollMfa, totpNow } from '../../testing/mfa-client.js';
import { assertAdminCanLogIn, REFRESH_COOKIE } from './index.js';
import { TokenService } from './internal/token.service.js';

// ADR-024 contra PostgreSQL real y por HTTP: tests 4 a 26 de su Verificación (1 a 3 son unitarios).

// Contraseña de las cuentas de prueba: se genera en cada corrida, no queda escrita en el repo.
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;
// Contraseñas nuevas que pasan la política: también se generan en cada corrida (sufijo aleatorio de
// 12 caracteres, puntaje 4 en el estimador).
const NEW_PASSWORD = `llanta-azul-${randomBytes(9).toString('base64url')}`;
const OTHER_NEW_PASSWORD = `bateria-grapa-${randomBytes(9).toString('base64url')}`;
// Contraseña incorrecta de los intentos fallidos: también se genera en cada corrida.
const WRONG = `incorrecta-${randomBytes(9).toString('base64url')}`;
const ORIGIN = 'http://localhost:8080';
const sellerRoleId = DEV_SEED.roles[1].id;
const adminRoleId = DEV_SEED.roles[0].id;
const sc1 = DEV_SEED.branches[1].id;
const orgId = DEV_SEED.organization.id;

let ipSeq = 0;
const nextIp = () => `10.40.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

// Ruta de prueba sin @AllowScopes: el meta-test prueba que una ruta nueva queda cubierta sola.
@Controller('meta-probe')
class MetaProbeController {
  @Get()
  @Self(NO_INPUT)
  probe() {
    return { ok: true };
  }
}
@Module({ controllers: [MetaProbeController] })
class MetaProbeModule {}

describe('cambio y reset de contraseña (ADR-024)', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let app: NestFastifyApplication;
  const hasher = new PasswordHasher();
  const logLines: string[] = [];

  const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
    (await conn.pool.query(text, values)).rows as T[];
  const post = (url: string, token: string | null, payload: unknown, ip = nextIp()) =>
    app.inject({
      method: 'POST',
      url,
      remoteAddress: ip,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: payload as Record<string, unknown>,
    });
  // Reloj de ADR-023: detenido, la espera de 1 s no depende de lo que tarde la máquina. Un acierto
  // y los fallos que le siguen necesitan clock.advance: el contador mira lo posterior al acierto.
  const clock = new FrozenAttemptClock();
  async function withFrozenClock(body: () => Promise<void>): Promise<void> {
    const [row] = await q<{ now: Date }>('select now() as now');
    clock.freeze(row!.now);
    try {
      await body();
    } finally {
      clock.release();
    }
  }

  const login = (username: string, password: string, ip = nextIp()) =>
    post('/api/v1/auth/login', null, { username, password }, ip);
  const loginOk = async (username: string, password = PASSWORD, ip = nextIp()) => {
    const res = await login(username, password, ip);
    expect(res.statusCode).toBe(200);
    return {
      res,
      token: res.json<{ accessToken: string }>().accessToken,
      refresh: res.cookies.find((c) => c.name === REFRESH_COOKIE)!.value,
    };
  };
  const refresh = (value: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      remoteAddress: nextIp(),
      headers: { origin: ORIGIN },
      cookies: { [REFRESH_COOKIE]: value },
    });
  const get = (url: string, token: string) =>
    app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
  const changePassword = (
    token: string,
    currentPassword: string,
    newPassword: string,
    ip?: string,
  ) => post('/api/v1/auth/password', token, { currentPassword, newPassword }, ip);
  const reset = (token: string, targetId: string, actorPassword = PASSWORD, ip?: string) =>
    post(`/api/v1/users/${targetId}/password-reset`, token, { actorPassword }, ip);

  let userSeq = 0;
  async function createUser(
    options: { status?: string; roleId?: string; branchId?: string | null } = {},
  ): Promise<{ id: string; username: string }> {
    const username = `pwd${++userSeq}`;
    const [user] = await q<{ id: string }>(
      `insert into app_user (organization_id, username, full_name, password_hash, status)
       values ($1, $2, 'Usuario de prueba', $3, $4) returning id`,
      [orgId, username, await hasher.hash(PASSWORD), options.status ?? 'ACTIVE'],
    );
    const roleId = options.roleId ?? sellerRoleId;
    const branchId =
      options.branchId === undefined ? (roleId === adminRoleId ? null : sc1) : options.branchId;
    await q('insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, $3)', [
      user!.id,
      roleId,
      branchId,
    ]);
    return { id: user!.id, username };
  }
  const createAdmin = (status = 'ACTIVE') =>
    createUser({ status, roleId: adminRoleId, branchId: null });

  // Un ADMIN sin 2FA solo enrola desde la sesión que cambia una contraseña temporal (ADR-031).
  async function sessionAfterTemporaryPassword(username: string, ip: string): Promise<string> {
    const temporary = `temporal-${randomBytes(12).toString('base64url')}`;
    await q(
      `update app_user set password_hash = $2, status = 'PENDING_PASSWORD_CHANGE',
         password_expires_at = now() + interval '1 hour'
       where username = $1`,
      [username, await hasher.hash(temporary)],
    );
    const { token } = await loginOk(username, temporary, ip);
    const changed = await changePassword(token, temporary, PASSWORD, ip);
    expect(changed.statusCode).toBe(200);
    return changed.json<{ accessToken: string }>().accessToken;
  }

  // Token full de un ADMIN por el camino real (ADR-020): la primera vez enrola el 2FA; después,
  // verifica un TOTP. Cualquiera de los dos deja el paso reciente que el reset exige (ADR-025 §2).
  const mfaSecrets = new Map<string, Buffer>();
  async function fullTokenFor(username: string): Promise<string> {
    const ip = nextIp();
    const { res, token } = await loginOk(username, PASSWORD, ip);
    const { scope } = res.json<{ scope: TokenScope }>();
    if (scope === 'mfa_enroll') {
      const enrolled = await enrollMfa(app, await sessionAfterTemporaryPassword(username, ip), ip);
      mfaSecrets.set(username, enrolled.secret);
      return enrolled.token;
    }
    expect(scope).toBe('mfa_verify');
    // El código del paso actual ya pudo usarse en este mismo paso: el test simula que pasó.
    await q(
      `update user_mfa set last_used_step = null
       where user_id = (select id from app_user where username = $1)`,
      [username],
    );
    const verified = await post(
      '/api/v1/auth/mfa/verify',
      token,
      { code: totpNow(mfaSecrets.get(username)!) },
      ip,
    );
    expect(verified.statusCode).toBe(200);
    return verified.json<{ accessToken: string }>().accessToken;
  }
  async function tokenWithScope(scope: TokenScope): Promise<string> {
    const user = await createUser();
    const { token } = await loginOk(user.username);
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
      sub: string;
      org: string;
      sid: string;
      branch: string | null;
      pv: number;
    };
    return app.get(TokenService, { strict: false }).sign({ ...claims, scope });
  }
  const ageAttempts = (username: string, seconds: number) =>
    q(
      `update login_attempt set occurred_at = occurred_at - make_interval(secs => $2)
       where lower(username_attempted) = lower($1)`,
      [username, seconds],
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
    q<{ actor_user_id: string | null; request_id: string | null; event: string }>(
      `select actor_user_id, request_id, row_to_json(audit_event)::text as event
       from audit_event where action = $1 and entity_id = $2`,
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
      imports: [AppModule.forRoot(config, logger), MetaProbeModule],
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
  });

  afterAll(async () => {
    await app?.close();
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  describe('rutas por alcance', () => {
    // ADR-024 §1. Las rutas fuera de la lista de cada alcance dan 403.
    const ALLOWED: Record<Exclude<TokenScope, 'full'>, string[]> = {
      password_change: [
        'POST /api/v1/auth/password',
        'POST /api/v1/auth/logout',
        'POST /api/v1/auth/logout-all',
      ],
      mfa_enroll: [
        'POST /api/v1/auth/mfa/enroll',
        'POST /api/v1/auth/mfa/enroll/confirm',
        'POST /api/v1/auth/logout',
        'POST /api/v1/auth/logout-all',
      ],
      mfa_verify: [
        'POST /api/v1/auth/mfa/verify',
        'POST /api/v1/auth/logout',
        'POST /api/v1/auth/logout-all',
      ],
    };

    function allRoutes(): { method: string; url: string }[] {
      const discovery = app.get(DiscoveryService);
      const scanner = app.get(MetadataScanner);
      const reflector = app.get(Reflector);
      const routes: { method: string; url: string }[] = [];
      for (const wrapper of discovery.getControllers()) {
        const metatype = wrapper.metatype as (new (...args: never[]) => unknown) | undefined;
        if (!metatype || !wrapper.instance) continue;
        const base = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
        const prototype = Object.getPrototypeOf(wrapper.instance) as Record<string, unknown>;
        for (const name of scanner.getAllMethodNames(prototype)) {
          const handler = prototype[name] as (...args: unknown[]) => unknown;
          const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
          const verb = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
          if (sub === undefined || verb === undefined) continue;
          if (reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [handler, metatype])) continue;
          const path = `/${[base, sub].filter((p) => p && p !== '/').join('/')}`.replace(
            /\/+/g,
            '/',
          );
          routes.push({
            method: RequestMethod[verb],
            url: routePath(path).replace(/:[A-Za-z]+/g, randomUUID()),
          });
        }
      }
      return routes;
    }

    it('4. meta-test: cada alcance solo entra a su lista; una ruta nueva sin decoradores queda cubierta', async () => {
      const routes = allRoutes();
      expect(routes.some((r) => r.url === '/api/v1/meta-probe')).toBe(true);
      expect(routes.some((r) => r.url === '/api/v1/auth/password')).toBe(true);
      for (const scope of Object.keys(ALLOWED) as (keyof typeof ALLOWED)[]) {
        for (const route of routes) {
          const key = `${route.method} ${route.url}`;
          const allowed = ALLOWED[scope].includes(key);
          // Token nuevo por ruta: logout y logout-all cierran la sesión.
          const token = await tokenWithScope(scope);
          const res = await app.inject({
            method: route.method as 'GET',
            url: route.url,
            remoteAddress: nextIp(),
            headers: { authorization: `Bearer ${token}` },
            ...(route.method === 'GET' ? {} : { payload: {} }),
          });
          if (route.url.startsWith('/api/v1/plataforma/')) {
            // ADR-039: un token de tienda no existe para la plataforma.
            expect(res.statusCode, `${scope} ${key}`).toBe(401);
          } else if (allowed) {
            expect([401, 403], `${scope} ${key}`).not.toContain(res.statusCode);
          } else {
            expect(res.statusCode, `${scope} ${key}`).toBe(403);
          }
        }
      }
      // Con full, la ruta nueva responde.
      expect((await get('/api/v1/meta-probe', await tokenWithScope('full'))).statusCode).toBe(200);
      // Tiempo propio: recorre cada ruta protegida con cada alcance y crea una sesión por ruta, así que
      // tarda en proporción a la cantidad de rutas. Las 11 del catálogo lo llevaron sobre los 30 s.
    }, 120_000);

    it('5. /auth/me: 403 con password_change, 200 con full', async () => {
      expect(
        (await get('/api/v1/auth/me', await tokenWithScope('password_change'))).statusCode,
      ).toBe(403);
      expect((await get('/api/v1/auth/me', await tokenWithScope('full'))).statusCode).toBe(200);
    });
  });

  describe('cambio de contraseña', () => {
    it('6. desde PENDING_PASSWORD_CHANGE: full, ACTIVE, sesiones viejas revocadas y evento', async () => {
      const user = await createUser({ status: 'PENDING_PASSWORD_CHANGE' });
      await q(
        "update app_user set password_expires_at = now() + interval '72 hours' where id = $1",
        [user.id],
      );
      const first = await loginOk(user.username);
      expect(first.res.json()).toMatchObject({ scope: 'password_change' });

      const res = await changePassword(first.token, PASSWORD, NEW_PASSWORD);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ scope: 'full' });
      const [row] = await q<{ status: string; password_expires_at: Date | null }>(
        'select status, password_expires_at from app_user where id = $1',
        [user.id],
      );
      expect(row).toEqual({ status: 'ACTIVE', password_expires_at: null });
      expect((await refresh(first.refresh)).statusCode).toBe(401);
      const cookie = res.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;
      expect((await refresh(cookie)).statusCode).toBe(200);
      expect(await activeSessions(user.id)).toBe(1);
      expect(await auditOf('auth.password_changed', user.id)).toHaveLength(1);
    });

    it('7. un ADMIN en PENDING_PASSWORD_CHANGE, después del cambio, recibe mfa_enroll', async () => {
      const admin = await createAdmin('PENDING_PASSWORD_CHANGE');
      const { token } = await loginOk(admin.username);
      const res = await changePassword(token, PASSWORD, NEW_PASSWORD);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ scope: 'mfa_enroll' });
    });

    it('8. contraseña actual incorrecta: 401 genérico, y al acumular, 429', async () => {
      const user = await createUser();
      const { token } = await loginOk(user.username);
      const ip = nextIp();
      await withFrozenClock(async () => {
        for (let i = 0; i < 3; i++) {
          const res = await changePassword(token, WRONG, NEW_PASSWORD, ip);
          expect(res.statusCode).toBe(401);
          expect(res.json()).toMatchObject({
            error: { code: 'LOGIN_FAILED', message: LOGIN_FAILED_MESSAGE },
          });
        }
        const throttled = await changePassword(token, PASSWORD, NEW_PASSWORD, ip);
        expect(throttled.statusCode).toBe(429);
        expect(throttled.json()).toMatchObject({ error: { code: 'LOGIN_THROTTLED' } });
        expect(throttled.headers['retry-after']).toBe('1');
      });
    });

    it('9. cada regla de la política da 422 y no cambia nada', async () => {
      const user = await createUser();
      const { token } = await loginOk(user.username);
      for (const candidate of [
        'Corta-1',
        'a'.repeat(129),
        PASSWORD,
        `${user.username}-mostrador-azul`,
        'qwerty123456',
        'Cochabamba2026',
      ]) {
        const res = await changePassword(token, PASSWORD, candidate);
        expect(res.statusCode, candidate).toBe(422);
        expect(JSON.stringify(res.json())).not.toContain(candidate);
      }
      expect((await login(user.username, PASSWORD)).statusCode).toBe(200);
    });

    it('10. un fallo a mitad de la transacción no cambia nada', async () => {
      const user = await createUser();
      const { token } = await loginOk(user.username);
      const audit = app.get(AuditService, { strict: false });
      const original = audit.record.bind(audit);
      const spy = vi
        .spyOn(audit, 'record')
        .mockImplementation((tx, event, overrides) =>
          event.action === 'auth.password_changed'
            ? Promise.reject(new Error('falla simulada'))
            : original(tx, event, overrides),
        );
      try {
        expect((await changePassword(token, PASSWORD, NEW_PASSWORD)).statusCode).toBe(500);
      } finally {
        spy.mockRestore();
      }
      expect((await get('/api/v1/auth/me', token)).statusCode).toBe(200);
      expect((await login(user.username, PASSWORD)).statusCode).toBe(200);
      expect((await login(user.username, NEW_PASSWORD)).statusCode).toBe(401);
    });

    it('11. NFKC de punta a punta: se cambia con la forma descompuesta y se entra con la compuesta', async () => {
      const user = await createUser();
      const { token } = await loginOk(user.username);
      const composed = 'mañana-llanta-azul-79';
      const decomposed = composed.normalize('NFD');
      expect(decomposed).not.toBe(composed);
      expect((await changePassword(token, PASSWORD, decomposed)).statusCode).toBe(200);
      expect((await login(user.username, composed)).statusCode).toBe(200);
    });

    it('12. dos cambios simultáneos con la misma contraseña actual: gana uno', async () => {
      const user = await createUser();
      const a = await loginOk(user.username);
      const b = await loginOk(user.username);
      const results = await Promise.all([
        changePassword(a.token, PASSWORD, NEW_PASSWORD),
        changePassword(b.token, PASSWORD, OTHER_NEW_PASSWORD),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 401]);
      const winner = results[0].statusCode === 200 ? NEW_PASSWORD : OTHER_NEW_PASSWORD;
      const loser = winner === NEW_PASSWORD ? OTHER_NEW_PASSWORD : NEW_PASSWORD;
      expect((await login(user.username, winner)).statusCode).toBe(200);
      expect((await login(user.username, loser)).statusCode).toBe(401);
      // La sesión nueva del ganador, más la del login de recién.
      expect(await activeSessions(user.id)).toBe(2);
    });
  });

  describe('reset por el admin', () => {
    it('13. un vendedor sin usuario.gestionar recibe 403', async () => {
      const actor = await createUser();
      const target = await createUser();
      const { token } = await loginOk(actor.username);
      expect((await reset(token, target.id)).statusCode).toBe(403);
    });

    // ADR-025 §2: en el MVP, el reset exige ADMIN con paso reciente, aunque otro rol tenga el permiso.
    it('14. un rol personalizado con usuario.gestionar, sin ADMIN, recibe 403', async () => {
      const [custom] = await q<{ id: string }>(
        `insert into role (organization_id, name, scope) values ($1, 'Supervisor 0B.4', 'ORGANIZATION') returning id`,
        [orgId],
      );
      await q(
        `insert into role_permission (role_id, permission_key) values ($1, 'usuario.gestionar')`,
        [custom!.id],
      );
      const actor = await createUser({ roleId: custom!.id, branchId: null });
      const { token } = await loginOk(actor.username);
      expect((await reset(token, (await createUser()).id)).statusCode).toBe(403);
      expect((await reset(token, (await createAdmin()).id)).statusCode).toBe(403);
    });

    it('15. un ADMIN resetea a otro ADMIN', async () => {
      const actor = await createAdmin();
      const target = await createAdmin();
      expect((await reset(await fullTokenFor(actor.username), target.id)).statusCode).toBe(200);
    });

    it('16. la contraseña del actor incorrecta: 401, y cuenta en ADR-023 hasta el 429', async () => {
      const actor = await createAdmin();
      const token = await fullTokenFor(actor.username);
      const target = await createUser();
      const ip = nextIp();
      await withFrozenClock(async () => {
        for (let i = 0; i < 3; i++) {
          expect((await reset(token, target.id, WRONG, ip)).statusCode).toBe(401);
        }
        expect((await reset(token, target.id, PASSWORD, ip)).statusCode).toBe(429);
      });
    });

    it('17. objetivo de otra organización o inexistente: 404; sobre sí mismo: 409', async () => {
      const actor = await createAdmin();
      const token = await fullTokenFor(actor.username);
      const [other] = await q<{ id: string }>(
        "insert into organization (name, slug) values ('Otra 0B.4', 'otra-0b4') returning id",
      );
      const [stranger] = await q<{ id: string }>(
        `insert into app_user (organization_id, username, full_name, password_hash)
         values ($1, 'extranjero', 'X', 'h') returning id`,
        [other!.id],
      );
      try {
        expect((await reset(token, stranger!.id)).statusCode).toBe(404);
      } finally {
        await q('delete from app_user where id = $1', [stranger!.id]);
        await q('delete from organization where id = $1', [other!.id]);
      }
      expect((await reset(token, randomUUID())).statusCode).toBe(404);
      expect((await reset(token, actor.id)).statusCode).toBe(409);
    });

    it('18. efectos del reset, y un fallo a mitad no cambia nada', async () => {
      const actor = await createAdmin();
      const token = await fullTokenFor(actor.username);

      // Fallo a mitad: el objetivo queda como estaba.
      const intact = await createUser();
      const intactSession = await loginOk(intact.username);
      const audit = app.get(AuditService, { strict: false });
      const original = audit.record.bind(audit);
      const spy = vi
        .spyOn(audit, 'record')
        .mockImplementation((tx, event, overrides) =>
          event.action === 'auth.password_reset'
            ? Promise.reject(new Error('falla simulada'))
            : original(tx, event, overrides),
        );
      try {
        expect((await reset(token, intact.id)).statusCode).toBe(500);
      } finally {
        spy.mockRestore();
      }
      expect((await get('/api/v1/auth/me', intactSession.token)).statusCode).toBe(200);
      expect((await login(intact.username, PASSWORD)).statusCode).toBe(200);

      // Reset exitoso.
      const target = await createUser();
      const targetSession = await loginOk(target.username);
      await q('update app_user set failed_login_count = 3 where id = $1', [target.id]);
      const res = await reset(token, target.id);
      expect(res.statusCode).toBe(200);
      const { temporaryPassword, expiresAt } = res.json<{
        temporaryPassword: string;
        expiresAt: string;
      }>();
      const hours = (new Date(expiresAt).getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(71.9);
      expect(hours).toBeLessThanOrEqual(72);
      const [row] = await q<{ status: string; failed_login_count: number }>(
        'select status, failed_login_count from app_user where id = $1',
        [target.id],
      );
      expect(row).toEqual({ status: 'PENDING_PASSWORD_CHANGE', failed_login_count: 0 });
      expect(await activeSessions(target.id)).toBe(0);
      expect((await get('/api/v1/auth/me', targetSession.token)).statusCode).toBe(401);
      const temp = await login(target.username, temporaryPassword);
      expect(temp.statusCode).toBe(200);
      expect(temp.json()).toMatchObject({ scope: 'password_change' });
      const [event] = await auditOf('auth.password_reset', target.id);
      expect(event!.actor_user_id).toBe(actor.id);
      expect(event!.event).not.toContain(temporaryPassword);
    });

    it('19. reset sobre un objetivo con reset pendiente: la temporal anterior deja de servir', async () => {
      const token = await fullTokenFor((await createAdmin()).username);
      const target = await createUser();
      const first = (await reset(token, target.id)).json<{
        temporaryPassword: string;
        expiresAt: string;
      }>();
      await q("update app_user set password_expires_at = now() + interval '1 hour' where id = $1", [
        target.id,
      ]);
      const second = (await reset(token, target.id)).json<{
        temporaryPassword: string;
        expiresAt: string;
      }>();
      expect(second.temporaryPassword).not.toBe(first.temporaryPassword);
      expect(new Date(second.expiresAt).getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
      expect((await login(target.username, first.temporaryPassword)).statusCode).toBe(401);
      expect((await login(target.username, second.temporaryPassword)).statusCode).toBe(200);
    });

    it('20. temporal vencida: mismo 401 que una contraseña incorrecta, en un tiempo comparable', async () => {
      const token = await fullTokenFor((await createAdmin()).username);
      const target = await createUser();
      const { temporaryPassword } = (await reset(token, target.id)).json<{
        temporaryPassword: string;
      }>();
      await q(
        "update app_user set password_expires_at = now() - interval '1 minute' where id = $1",
        [target.id],
      );

      const expired = await login(target.username, temporaryPassword);
      const wrong = await login(target.username, 'otra-cosa-cualquiera');
      expect(expired.statusCode).toBe(401);
      const body = (r: typeof expired) => ({
        ...r.json<{ error: object }>().error,
        requestId: undefined,
      });
      expect(body(expired)).toEqual(body(wrong));
      const [attempt] = await q<{ reason: string }>(
        `select reason from login_attempt where username_attempted = $1 and reason = 'TEMP_EXPIRED'`,
        [target.username],
      );
      expect(attempt).toEqual({ reason: 'TEMP_EXPIRED' });

      const timed = async (password: string) => {
        const t0 = performance.now();
        expect((await login(target.username, password)).statusCode).toBe(401);
        return performance.now() - t0;
      };
      const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
      const a: number[] = [];
      const b: number[] = [];
      for (let i = 0; i < 15; i++) {
        a.push(await timed(temporaryPassword));
        b.push(await timed('otra-cosa-cualquiera'));
        // Fuera de la ventana: este test mide tiempos, no el retraso por cuenta.
        await ageAttempts(target.username, 3600);
      }
      expect(Math.min(median(a), median(b)) / Math.max(median(a), median(b))).toBeGreaterThan(0.5);
    });
  });

  describe('comando reset-password e invariante de ADMIN', () => {
    it('21. reset-password: sistema como actor, sesiones revocadas, temporal solo por stdout', async () => {
      const admin = await createAdmin();
      const session = await loginOk(admin.username);
      const before = logLines.length;
      const result = await resetPassword(conn.db, { username: admin.username }, hasher);
      let printed = '';
      printTemporaryPassword(admin.username, result, (text) => {
        printed += text;
      });
      expect(printed).toContain(result.temporaryPassword);
      expect(logLines.slice(before).join('\n')).not.toContain(result.temporaryPassword);

      const [row] = await q<{ status: string; failed_login_count: number; expires: boolean }>(
        `select status, failed_login_count, password_expires_at > now() as expires from app_user where id = $1`,
        [admin.id],
      );
      expect(row).toEqual({
        status: 'PENDING_PASSWORD_CHANGE',
        failed_login_count: 0,
        expires: true,
      });
      expect(await activeSessions(admin.id)).toBe(0);
      expect((await get('/api/v1/auth/me', session.token)).statusCode).toBe(401);
      const [event] = await auditOf('auth.password_reset', admin.id);
      expect(event).toMatchObject({ actor_user_id: null, request_id: 'cli:reset-password' });
      expect(event!.event).not.toContain(result.temporaryPassword);
    });

    it('22. siempre queda un ADMIN que puede entrar', async () => {
      // Dos admins: el reset de uno por el otro deja al actor.
      const actor = await createAdmin();
      const target = await createAdmin();
      expect((await reset(await fullTokenFor(actor.username), target.id)).statusCode).toBe(200);

      // Sobre sí mismo, 409.
      expect((await reset(await fullTokenFor(actor.username), actor.id)).statusCode).toBe(409);

      // La invariante rechaza una transacción que dejaría sin admin que pueda entrar.
      await expect(
        conn.db.transaction(async (tx) => {
          await tx.execute(
            `update app_user set status = 'DISABLED' where id in (
               select a.user_id from user_role_assignment a join role r on r.id = a.role_id
               where r.system_key = 'ADMIN')`,
          );
          await assertAdminCanLogIn(tx, orgId);
        }),
      ).rejects.toThrow(/sin un administrador/);
      // El rollback dejó todo como estaba.
      expect((await login(actor.username, PASSWORD)).statusCode).toBe(200);
    });
  });

  describe('caminos de login: freno y contadores (ADR-023, ADR-024)', () => {
    const wrongPassword = () => `mal-${randomBytes(6).toString('hex')}`;
    const failedCount = async (id: string) =>
      (
        await q<{ failed_login_count: number }>(
          'select failed_login_count from app_user where id = $1',
          [id],
        )
      )[0]!.failed_login_count;
    const reasons = (username: string) =>
      q<{ reason: string; ip: string | null }>(
        `select reason, ip from login_attempt where username_attempted = $1 order by occurred_at`,
        [username],
      );
    const failTimes = async (username: string, times: number) => {
      for (let i = 0; i < times; i++) {
        expect((await login(username, wrongPassword())).statusCode).toBe(401);
      }
    };

    it('27. una temporal vencida suma al freno de cuenta', async () => {
      const user = await createUser({ status: 'PENDING_PASSWORD_CHANGE' });
      await q(
        "update app_user set password_expires_at = now() - interval '1 minute' where id = $1",
        [user.id],
      );
      await withFrozenClock(async () => {
        for (let i = 0; i < 5; i++) {
          expect((await login(user.username, PASSWORD)).statusCode).toBe(401);
        }
        expect(await failedCount(user.id)).toBe(5);
        expect((await login(user.username, PASSWORD)).statusCode).toBe(429);
      });
    });

    it('28. una cuenta DISABLED suma al freno aunque la contraseña sea correcta', async () => {
      const user = await createUser({ status: 'DISABLED' });
      await withFrozenClock(async () => {
        for (let i = 0; i < 5; i++) {
          expect((await login(user.username, PASSWORD)).statusCode).toBe(401);
        }
        expect(await failedCount(user.id)).toBe(5);
        expect((await login(user.username, PASSWORD)).statusCode).toBe(429);
      });
    });

    it('29. el éxito completo sin 2FA reinicia failed_login_count y la espera', async () => {
      const user = await createUser();
      await failTimes(user.username, 4);
      expect(await failedCount(user.id)).toBe(4);
      await loginOk(user.username);
      expect(await failedCount(user.id)).toBe(0);
      // Sin el reinicio, serían 8 fallos y este login esperaría.
      await failTimes(user.username, 4);
      expect((await login(user.username, PASSWORD)).statusCode).toBe(200);
    });

    it('30. pendiente de cambio: el acierto es parcial; no reinicia ni hace conocida la IP', async () => {
      const user = await createUser({ status: 'PENDING_PASSWORD_CHANGE' });
      const partialIp = nextIp();
      await withFrozenClock(async () => {
        await failTimes(user.username, 4);
        const { token } = await loginOk(user.username, PASSWORD, partialIp);
        expect(await failedCount(user.id)).toBe(4);
        expect(await reasons(user.username)).toContainEqual({ reason: 'PARTIAL', ip: partialIp });
        // Una contraseña nueva rechazada por la política tampoco reinicia.
        expect((await changePassword(token, PASSWORD, 'corta', partialIp)).statusCode).toBe(422);
        expect(await failedCount(user.id)).toBe(4);
        // Un fallo más llega al umbral, y la IP del acierto parcial no quedó exenta.
        await failTimes(user.username, 1);
        expect((await login(user.username, PASSWORD, partialIp)).statusCode).toBe(429);
      });
    });

    it('31. sin 2FA, el cambio de contraseña exitoso cuenta como login completo', async () => {
      const user = await createUser({ status: 'PENDING_PASSWORD_CHANGE' });
      const homeIp = nextIp();
      await withFrozenClock(async () => {
        await failTimes(user.username, 3);
        const { token } = await loginOk(user.username, PASSWORD, homeIp);
        expect((await changePassword(token, PASSWORD, NEW_PASSWORD, homeIp)).statusCode).toBe(200);
        expect(await failedCount(user.id)).toBe(0);
        expect(await reasons(user.username)).toContainEqual({ reason: 'SUCCESS', ip: homeIp });
        // La IP quedó conocida: con la cuenta frenada desde otras IP, desde ella se entra.
        clock.advance(1000);
        await failTimes(user.username, 5);
        expect((await login(user.username, NEW_PASSWORD)).statusCode).toBe(429);
        expect((await login(user.username, NEW_PASSWORD, homeIp)).statusCode).toBe(200);
      });
    });

    it('32. con 2FA pendiente, el cambio exitoso no cuenta como login completo', async () => {
      const admin = await createAdmin('PENDING_PASSWORD_CHANGE');
      const ip = nextIp();
      await failTimes(admin.username, 3);
      const { token } = await loginOk(admin.username, PASSWORD, ip);
      const changed = await changePassword(token, PASSWORD, NEW_PASSWORD, ip);
      expect(changed.statusCode).toBe(200);
      expect(changed.json()).toMatchObject({ scope: 'mfa_enroll' });
      expect(await failedCount(admin.id)).toBe(3);
      expect((await reasons(admin.username)).map((r) => r.reason)).not.toContain('SUCCESS');
    });
  });

  describe('transversales', () => {
    it('23. Cache-Control: no-store en reset, login, refresh, cambio y active-branch', async () => {
      const user = await createUser();
      const { res: loginRes, token, refresh: value } = await loginOk(user.username);
      expect(loginRes.headers['cache-control']).toBe('no-store');
      expect((await refresh(value)).headers['cache-control']).toBe('no-store');
      const branch = await post('/api/v1/auth/active-branch', token, {
        branchCode: DEV_SEED.branches[1].code,
      });
      expect(branch.headers['cache-control']).toBe('no-store');
      const resetRes = await reset(
        await fullTokenFor((await createAdmin()).username),
        (await createUser()).id,
      );
      expect(resetRes.headers['cache-control']).toBe('no-store');
      const change = await changePassword(token, PASSWORD, NEW_PASSWORD);
      expect(change.statusCode).toBe(200);
      expect(change.headers['cache-control']).toBe('no-store');
    });

    it('24. ni el log ni la auditoría contienen las contraseñas actual, nueva, del actor ni temporal', async () => {
      const before = logLines.length;
      const user = await createUser();
      const { token } = await loginOk(user.username);
      const fresh = `farol-nube-${randomBytes(9).toString('base64url')}`;
      expect((await changePassword(token, PASSWORD, fresh)).statusCode).toBe(200);
      const actor = await createAdmin();
      const resetRes = await reset(await fullTokenFor(actor.username), user.id);
      expect(resetRes.headers['cache-control']).toBe('no-store');
      const { temporaryPassword } = resetRes.json<{ temporaryPassword: string }>();

      const log = logLines.slice(before).join('\n');
      const audit = (
        await q<{ t: string }>('select row_to_json(audit_event)::text as t from audit_event')
      )
        .map((r) => r.t)
        .join('\n');
      for (const secret of [PASSWORD, fresh, temporaryPassword]) {
        expect(log).not.toContain(secret);
        expect(audit).not.toContain(secret);
      }
    });

    it('25. un cuerpo de más de 8 KB en login y en reset da 413', async () => {
      const big = { username: 'x', password: randomBytes(9 * 1024).toString('hex') };
      expect((await post('/api/v1/auth/login', null, big)).statusCode).toBe(413);
      expect(
        (
          await post(`/api/v1/users/${randomUUID()}/password-reset`, null, {
            actorPassword: randomBytes(9 * 1024).toString('hex'),
          })
        ).statusCode,
      ).toBe(413);
    });

    it('26. UNLOCKED reinicia la espera y la alerta, sin IP y sin hacer conocida ninguna IP', async () => {
      const user = await createUser();
      await withFrozenClock(async () => {
        for (let i = 0; i < 5; i++) await login(user.username, WRONG);
        expect((await login(user.username, PASSWORD)).statusCode).toBe(429);
      });
      await unlockUser(conn.db, { username: user.username });
      const [row] = await q<{ failed_login_count: number }>(
        'select failed_login_count from app_user where id = $1',
        [user.id],
      );
      expect(row!.failed_login_count).toBe(0);
      const [unlocked] = await q<{ ip: string | null }>(
        `select ip from login_attempt where username_attempted = $1 and reason = 'UNLOCKED'`,
        [user.username],
      );
      expect(unlocked).toEqual({ ip: null });
      // Ninguna IP quedó conocida: cinco fallos más desde IP nuevas y el sexto espera.
      await withFrozenClock(async () => {
        for (let i = 0; i < 5; i++) await login(user.username, WRONG);
        expect((await login(user.username, PASSWORD)).statusCode).toBe(429);
      });
    });
  });
});
