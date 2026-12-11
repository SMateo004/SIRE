import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { LOGIN_FAILED_MESSAGE, LOGIN_THROTTLED_MESSAGE } from '@sisrep/shared';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { FrozenAttemptClock } from '../../testing/frozen-clock.js';
import { AttemptClock } from './internal/credential-attempts.js';
import { unlockUser } from '../../cli/unlock-user-core.js';
import { DEV_SEED, seedDev } from '../../cli/seed-dev.js';
import { ARGON2_PARAMS, PasswordHasher } from '../../infra/crypto/index.js';
import { createLogger, PinoNestLogger } from '../../infra/logging/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { REFRESH_COOKIE } from './index.js';

// ADR-005 y ADR-023 contra PostgreSQL real, por HTTP y con el módulo completo. Cada caso usa su
// propia IP (remoteAddress) para que los contadores de intentos y el rate limit no se mezclen.

// Contraseña de las cuentas de prueba: se genera en cada corrida, no queda escrita en el repo.
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;
// Contraseña incorrecta de los intentos fallidos: también se genera en cada corrida.
const WRONG = `incorrecta-${randomBytes(9).toString('base64url')}`;
const ORIGIN = 'http://localhost:8080';
// Única dirección de proxy de confianza (TRUST_PROXY): solo su X-Forwarded-For cuenta.
const PROXY_IP = '10.99.0.1';
const sellerRoleId = DEV_SEED.roles[1].id;
const sc1 = DEV_SEED.branches[1].id;

let ipSeq = 0;
const nextIp = () => `10.30.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

describe('autenticación (ADR-005)', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let app: NestFastifyApplication;
  const hasher = new PasswordHasher();
  const logLines: string[] = [];

  const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
    (await conn.pool.query(text, values)).rows as T[];

  const login = (body: Record<string, unknown>, ip: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: ip,
      headers,
      payload: body,
    });
  const loginOk = async (username: string, ip = nextIp()) => {
    const res = await login({ username, password: PASSWORD }, ip);
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === REFRESH_COOKIE)!;
    return { res, token: res.json<{ accessToken: string }>().accessToken, refresh: cookie.value };
  };
  const refresh = (value: string | undefined, ip = nextIp(), origin: string | null = ORIGIN) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      remoteAddress: ip,
      headers: origin ? { origin } : {},
      ...(value !== undefined && { cookies: { [REFRESH_COOKIE]: value } }),
    });
  const get = (url: string, token: string) =>
    app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });

  let userSeq = 0;
  // Vendedor de SC1 creado para un solo caso, con la contraseña de prueba.
  async function createSeller(status = 'ACTIVE'): Promise<{ id: string; username: string }> {
    const username = `vend${++userSeq}`;
    const [user] = await q<{ id: string }>(
      `insert into app_user (organization_id, username, full_name, password_hash, status)
       values ($1, $2, 'Vendedor de prueba', $3, $4) returning id`,
      [DEV_SEED.organization.id, username, await hasher.hash(PASSWORD), status],
    );
    await q('insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, $3)', [
      user!.id,
      sellerRoleId,
      sc1,
    ]);
    return { id: user!.id, username };
  }
  // El servidor no duerme (ADR-023): para simular que pasó el tiempo, se corren hacia atrás los
  // intentos registrados de una cuenta.
  const ageAttempts = (username: string, seconds: number) =>
    q(
      `update login_attempt set occurred_at = occurred_at - make_interval(secs => $2)
       where lower(username_attempted) = lower($1)`,
      [username, seconds],
    );
  // Detiene el reloj de ADR-023 en el instante actual de la base. Al soltarlo, corre hacia atrás los
  // intentos de las cuentas del test, así ninguno queda con una hora futura para el reloj real.
  const clock = new FrozenAttemptClock();
  async function withFrozenClock(
    usernames: string[],
    body: (frozenAt: Date) => Promise<void>,
  ): Promise<void> {
    const [row] = await q<{ now: Date }>('select now() as now');
    clock.freeze(row!.now);
    try {
      await body(row!.now);
    } finally {
      clock.release();
      for (const username of usernames) await ageAttempts(username, 65);
    }
  }
  type Reply = Awaited<ReturnType<typeof login>>;
  const expectThrottled = (res: Reply, retryAfter: number) => {
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({
      error: { code: 'LOGIN_THROTTLED', message: LOGIN_THROTTLED_MESSAGE },
    });
    expect(Number(res.headers['retry-after'])).toBe(retryAfter);
  };
  const auditActions = async (entityId: string) =>
    (
      await q<{ action: string }>(
        'select action from audit_event where entity_id = $1 order by occurred_at',
        [entityId],
      )
    ).map((r) => r.action);

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    await seedDev(conn.db, { nodeEnv: 'test', allow: true, password: PASSWORD }, hasher);

    const config = testAppConfig({
      databaseUrl: tdb.url('app_rw'),
      logLevel: 'debug',
      trustProxy: [PROXY_IP],
    });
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
  });

  afterAll(async () => {
    await app?.close();
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  describe('login', () => {
    it('entrega un access token y el refresh en una cookie HttpOnly, Secure, SameSite=Strict', async () => {
      const { res, token } = await loginOk('vendedor1');
      expect(res.json()).toMatchObject({ tokenType: 'Bearer', expiresIn: 600, scope: 'full' });
      const cookie = res.cookies.find((c) => c.name === REFRESH_COOKIE)!;
      expect(cookie).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: 'Strict',
        path: '/api/v1/auth',
      });
      expect(res.json()).not.toHaveProperty('refreshToken');

      const me = await get('/api/v1/auth/me', token);
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({
        user: { username: 'vendedor1' },
        activeBranchId: sc1,
        accessibleBranchIds: [sc1],
        scope: 'full',
      });
    });

    it('un ADMIN sin 2FA solo obtiene el alcance mfa_enroll y no pasa de ahí', async () => {
      const { res, token } = await loginOk('admin');
      expect(res.json()).toMatchObject({ scope: 'mfa_enroll' });
      // ADR-024 §1: /auth/me es solo de full.
      expect((await get('/api/v1/auth/me', token)).statusCode).toBe(403);
      expect((await get('/api/v1/auth/sessions', token)).statusCode).toBe(403);
    });

    it('una cuenta PENDING_PASSWORD_CHANGE obtiene el alcance password_change', async () => {
      const user = await createSeller('PENDING_PASSWORD_CHANGE');
      const { res, token } = await loginOk(user.username);
      expect(res.json()).toMatchObject({ scope: 'password_change' });
      expect((await get('/api/v1/auth/sessions', token)).statusCode).toBe(403);
    });

    it('deja el evento auth.login_succeeded con el usuario como actor', async () => {
      const user = await createSeller();
      await loginOk(user.username);
      const [event] = await q<{ actor_user_id: string; entity_type: string }>(
        "select actor_user_id, entity_type from audit_event where action = 'auth.login_succeeded' and actor_user_id = $1",
        [user.id],
      );
      expect(event).toEqual({ actor_user_id: user.id, entity_type: 'auth_session' });
    });
  });

  describe('no enumeración de usuarios', () => {
    // Ya no hay cuentas bloqueadas (ADR-023): la espera, que tampoco revela si la cuenta existe, se
    // prueba en "una cuenta inexistente recibe la misma espera".
    it('inexistente, contraseña incorrecta y desactivada: mismo código y mismo cuerpo', async () => {
      const wrong = await createSeller();
      const disabled = await createSeller('DISABLED');

      const cases = [
        { username: 'no-existe', password: PASSWORD },
        { username: wrong.username, password: WRONG },
        { username: disabled.username, password: PASSWORD },
      ];
      const bodies = [];
      for (const body of cases) {
        const res = await login(body, nextIp());
        expect(res.statusCode).toBe(401);
        const { error } = res.json<{ error: Record<string, unknown> }>();
        bodies.push({ ...error, requestId: undefined });
      }
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      expect(bodies[0]).toMatchObject({ code: 'LOGIN_FAILED', message: LOGIN_FAILED_MESSAGE });
    });

    it('el tiempo de respuesta no revela si el usuario existe', async () => {
      const existing = await createSeller();
      // 31 pares: con otros archivos en paralelo (CI), 15 dejaban la mediana a merced de la carga.
      const N = 31;
      const timed = async (username: string) => {
        const t0 = performance.now();
        const res = await login({ username, password: WRONG }, nextIp());
        expect(res.statusCode).toBe(401);
        return performance.now() - t0;
      };
      const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
      const known: number[] = [];
      const unknown: number[] = [];
      // Intercalados, para que una carga pasajera de la máquina afecte a los dos por igual.
      for (let i = 0; i < N; i++) {
        known.push(await timed(existing.username));
        unknown.push(await timed(`fantasma${i}`));
        // Fuera de la ventana: este test mide tiempos, no el retraso por cuenta.
        await ageAttempts(existing.username, 3600);
      }
      const a = median(known);
      const b = median(unknown);
      // Margen amplio y relativo: el más rápido tarda al menos la mitad que el más lento. Sin el hash
      // de relleno, el inexistente respondería en ~1 ms frente a decenas de ms (proporción ~0,05).
      // Un margen absoluto en ms no serviría: pasaría aunque faltara el hash.
      expect(Math.min(a, b) / Math.max(a, b)).toBeGreaterThan(0.5);
    });

    it('un usuario inexistente se verifica contra un hash de relleno argon2id con los mismos parámetros', async () => {
      const hasher = app.get(PasswordHasher, { strict: false });
      const verify = vi.spyOn(hasher, 'verify');
      try {
        await login({ username: 'no-existe-relleno', password: WRONG }, nextIp());
        expect(verify).toHaveBeenCalledTimes(1);
        const [usedHash, usedPassword] = verify.mock.calls[0]!;
        expect(usedPassword).toBe(WRONG);
        const { memoryCost, timeCost, parallelism } = ARGON2_PARAMS;
        expect(
          String(usedHash).startsWith(
            `$argon2id$v=19$m=${memoryCost},t=${timeCost},p=${parallelism}$`,
          ),
        ).toBe(true);
        // No es el hash de ninguna cuenta.
        const owners = await q('select 1 from app_user where password_hash = $1', [usedHash]);
        expect(owners).toHaveLength(0);
      } finally {
        verify.mockRestore();
      }
    });
  });

  describe('retraso progresivo "no antes de" (ADR-023)', () => {
    it('por par cuenta + IP: desde el 3.er fallo, el siguiente intento antes de tiempo da 429', async () => {
      const user = await createSeller();
      const ip = nextIp();
      await withFrozenClock([user.username], async () => {
        for (let i = 0; i < 3; i++) {
          expect((await login({ username: user.username, password: WRONG }, ip)).statusCode).toBe(
            401,
          );
        }
        // Sin dormir: responde al instante, sin verificar la contraseña.
        expectThrottled(await login({ username: user.username, password: PASSWORD }, ip), 1);
        // Desde otra IP la cuenta todavía no llegó a su umbral (5): entra a verificar.
        expect(
          (await login({ username: user.username, password: WRONG }, nextIp())).statusCode,
        ).toBe(401);
        // Pasado el segundo, el par vuelve a aceptar un intento; el siguiente espera 2 s.
        clock.advance(1000);
        expect((await login({ username: user.username, password: WRONG }, ip)).statusCode).toBe(
          401,
        );
        expectThrottled(await login({ username: user.username, password: WRONG }, ip), 2);
      });
    });

    it('por cuenta, desde cualquier IP: desde el 5.º fallo, con tope de 60 s', async () => {
      const user = await createSeller();
      await withFrozenClock([user.username], async (frozenAt) => {
        for (let i = 0; i < 5; i++) {
          expect(
            (await login({ username: user.username, password: WRONG }, nextIp())).statusCode,
          ).toBe(401);
        }
        expectThrottled(await login({ username: user.username, password: WRONG }, nextIp()), 1);
        // Con muchos fallos en la ventana, el retraso llega al tope y no lo pasa.
        await q(
          `insert into login_attempt (organization_id, username_attempted, ip, success, reason, occurred_at)
           select $1, $2, ('10.77.0.' || g)::inet, false, 'BAD_CREDENTIALS', $3 from generate_series(1, 15) g`,
          [DEV_SEED.organization.id, user.username, frozenAt],
        );
        expectThrottled(await login({ username: user.username, password: PASSWORD }, nextIp()), 60);
        // Nunca bloquea: pasado el minuto, la contraseña correcta entra.
        clock.advance(60_000);
        expect(
          (await login({ username: user.username, password: PASSWORD }, nextIp())).statusCode,
        ).toBe(200);
      });
    });

    it('un intento rechazado antes de tiempo no alarga la espera ni cuenta como fallo', async () => {
      const user = await createSeller();
      await withFrozenClock([user.username], async () => {
        for (let i = 0; i < 5; i++)
          await login({ username: user.username, password: WRONG }, nextIp());
        // Con el reloj detenido, la espera es exactamente 1 s en cada uno de los 10 rechazos.
        for (let i = 0; i < 10; i++) {
          expectThrottled(await login({ username: user.username, password: WRONG }, nextIp()), 1);
        }
        const [row] = await q<{ failed_login_count: number }>(
          'select failed_login_count from app_user where id = $1',
          [user.id],
        );
        expect(row!.failed_login_count).toBe(5);
        // A los 999 ms todavía espera; a los 1000 ms, entra.
        clock.advance(999);
        expectThrottled(await login({ username: user.username, password: PASSWORD }, nextIp()), 1);
        clock.advance(1);
        expect(
          (await login({ username: user.username, password: PASSWORD }, nextIp())).statusCode,
        ).toBe(200);
      });
    });

    it('una cuenta inexistente recibe la misma espera: el 429 no revela si existe', async () => {
      const ghost = 'nadie-existe-aqui';
      for (let i = 0; i < 5; i++) {
        expect((await login({ username: ghost, password: WRONG }, nextIp())).statusCode).toBe(401);
      }
      expectThrottled(await login({ username: ghost, password: WRONG }, nextIp()), 1);
    });

    it('ADMIN: 20 intentos en paralelo desde 20 IP; solo pasan los del umbral, el resto 429 sin verificar', async () => {
      const hasher = app.get(PasswordHasher, { strict: false });
      await withFrozenClock(['admin'], async () => {
        const verify = vi.spyOn(hasher, 'verify');
        try {
          const results = await Promise.all(
            Array.from({ length: 20 }, () =>
              login({ username: 'admin', password: WRONG }, nextIp()),
            ),
          );
          const codes = results.map((r) => r.statusCode);
          // El bloqueo por cuenta serializa la reserva del turno: exactamente 5 se verifican.
          expect(codes.filter((c) => c === 401)).toHaveLength(5);
          expect(codes.filter((c) => c === 429)).toHaveLength(15);
          expect(verify).toHaveBeenCalledTimes(5);
        } finally {
          verify.mockRestore();
        }
        const [admin] = await q<{ failed_login_count: number }>(
          "select failed_login_count from app_user where username = 'admin'",
        );
        // Sin bloqueo duro, tampoco para ADMIN: solo espera. Con 5 fallos, 1 s exacto.
        expect(admin).toEqual({ failed_login_count: 5 });
        expectThrottled(await login({ username: 'admin', password: PASSWORD }, nextIp()), 1);
        clock.advance(1000);
        expect((await login({ username: 'admin', password: PASSWORD }, nextIp())).statusCode).toBe(
          200,
        );
      });
    });

    it('cada 10 fallos de una cuenta, ADMIN o no, deja auth.suspicious_attempts, aunque el ataque sea lento', async () => {
      const user = await createSeller();
      for (let i = 0; i < 10; i++) {
        expect(
          (await login({ username: user.username, password: WRONG }, nextIp())).statusCode,
        ).toBe(401);
        // Ataque lento: cada fallo queda fuera de la ventana de 15 min antes del siguiente. El
        // contador de la alerta no tiene ventana: solo vuelve a cero con un acierto.
        await ageAttempts(user.username, 16 * 60);
      }
      expect(await auditActions(user.id)).toContain('auth.suspicious_attempts');
      expect(await auditActions(user.id)).not.toContain('auth.locked');
    });

    it('unlock-user reinicia el contador: el siguiente intento no espera', async () => {
      const user = await createSeller();
      for (let i = 0; i < 5; i++)
        await login({ username: user.username, password: WRONG }, nextIp());
      expectThrottled(await login({ username: user.username, password: PASSWORD }, nextIp()), 1);
      await expect(unlockUser(conn.db, { username: user.username })).resolves.toMatchObject({
        previousFailures: 5,
      });
      const [unlockEvent] = await q<{ request_id: string; actor_user_id: string | null }>(
        "select request_id, actor_user_id from audit_event where action = 'auth.unlocked' and entity_id = $1",
        [user.id],
      );
      expect(unlockEvent).toEqual({ request_id: 'cli:unlock-user', actor_user_id: null });
      expect(
        (await login({ username: user.username, password: PASSWORD }, nextIp())).statusCode,
      ).toBe(200);
    });

    it('los contadores son por organización: un acierto en otra no reinicia la espera', async () => {
      const user = await createSeller();
      const [other] = await q<{ id: string }>(
        "insert into organization (name, slug) values ('Otra tienda', 'otra-3b') returning id",
      );
      try {
        for (let i = 0; i < 5; i++) {
          await login({ username: user.username, password: WRONG, organization: 'demo' }, nextIp());
        }
        // Un acierto del mismo nombre de usuario en otra organización (sin sesión ni auditoría,
        // para poder borrar la organización después)…
        await q(
          `insert into login_attempt (organization_id, username_attempted, success, reason)
           values ($1, $2, true, 'SUCCESS')`,
          [other!.id, user.username],
        );
        // …no reinicia el contador de la cuenta de demo.
        expectThrottled(
          await login(
            { username: user.username, password: PASSWORD, organization: 'demo' },
            nextIp(),
          ),
          1,
        );
      } finally {
        await q('delete from login_attempt where organization_id = $1', [other!.id]);
        await q('delete from organization where id = $1', [other!.id]);
      }
    });

    it('IP conocida: el atacante abre cada ventana durante 5 ciclos y el dueño entra sin 429', async () => {
      const owner = await createSeller();
      const ownerIp = nextIp();
      // El dueño ya inició sesión desde su PC: esa IP queda conocida durante 30 días.
      await loginOk(owner.username, ownerIp);

      // El atacante llega al umbral (5) desde IP desconocidas…
      for (let i = 0; i < 5; i++) {
        expect(
          (await login({ username: owner.username, password: WRONG }, nextIp())).statusCode,
        ).toBe(401);
      }
      // …y durante 5 ciclos dispara un fallo desde otra IP justo cuando se abre la ventana.
      for (let cycle = 0; cycle < 5; cycle++) {
        await ageAttempts(owner.username, 2 ** cycle + 0.1);
        expect(
          (await login({ username: owner.username, password: WRONG }, nextIp())).statusCode,
        ).toBe(401);
        // Desde una IP desconocida la cuenta sigue limitada, y la espera crece: 2, 4, 8, 16, 32 s.
        expectThrottled(
          await login({ username: owner.username, password: PASSWORD }, nextIp()),
          2 ** (cycle + 1),
        );
      }
      // El dueño, desde su IP conocida, entra en ese mismo momento sin esperar.
      const res = await login({ username: owner.username, password: PASSWORD }, ownerIp);
      expect(res.statusCode).toBe(200);
    });

    it('IP conocida: sus fallos no cuentan para la cuenta, pero sí para el par', async () => {
      const owner = await createSeller();
      const ownerIp = nextIp();
      await loginOk(owner.username, ownerIp);
      // Tres fallos desde la IP conocida: el par (3) la frena a ella…
      for (let i = 0; i < 3; i++) {
        expect(
          (await login({ username: owner.username, password: WRONG }, ownerIp)).statusCode,
        ).toBe(401);
      }
      expectThrottled(await login({ username: owner.username, password: PASSWORD }, ownerIp), 1);
      // …pero no sumaron al contador por cuenta: desde una IP desconocida no hay espera.
      expect(
        (await login({ username: owner.username, password: PASSWORD }, nextIp())).statusCode,
      ).toBe(200);
    });

    it('un PENDING de más de 30 s (el proceso cayó a mitad del login) cuenta como fallo', async () => {
      const crashed = await createSeller();
      const control = await createSeller();
      // Con la hora del reloj detenido: la espera de 1 s no depende de lo que tarde la máquina.
      const seed = async (username: string, withPending: boolean, at: Date) => {
        await q(
          `insert into login_attempt (organization_id, username_attempted, ip, success, reason, occurred_at)
           select $1, $2, ('10.88.0.' || g)::inet, false, 'BAD_CREDENTIALS', $3::timestamptz
           from generate_series(1, 4) g`,
          [DEV_SEED.organization.id, username, at],
        );
        if (withPending) {
          await q(
            `insert into login_attempt (organization_id, username_attempted, ip, success, reason, occurred_at)
             values ($1, $2, '10.88.1.1', false, 'PENDING', $3::timestamptz - interval '31 seconds')`,
            [DEV_SEED.organization.id, username, at],
          );
        }
      };
      await withFrozenClock([crashed.username, control.username], async (frozenAt) => {
        await seed(crashed.username, true, frozenAt);
        await seed(control.username, false, frozenAt);
        // 4 fallos + 1 PENDING viejo = 5: llega al umbral de la cuenta.
        expectThrottled(
          await login({ username: crashed.username, password: PASSWORD }, nextIp()),
          1,
        );
        // Sin el PENDING, 4 fallos no alcanzan.
        expect(
          (await login({ username: control.username, password: PASSWORD }, nextIp())).statusCode,
        ).toBe(200);
      });
    });

    it('el lock por cuenta se toma igual para un usuario inexistente: 20 en paralelo, solo 5 verifican', async () => {
      const hasher = app.get(PasswordHasher, { strict: false });
      const verify = vi.spyOn(hasher, 'verify');
      try {
        // Con el reloj detenido, como el caso de ADMIN: si los 20 tardan más de 1 s en una máquina
        // cargada, con el reloj real se abriría la ventana del 6.º y el resultado dependería del tiempo.
        await withFrozenClock(['fantasma-en-paralelo'], async () => {
          const results = await Promise.all(
            Array.from({ length: 20 }, () =>
              login({ username: 'fantasma-en-paralelo', password: WRONG }, nextIp()),
            ),
          );
          const codes = results.map((r) => r.statusCode);
          // Mismo resultado que con ADMIN: el atacante no distingue una cuenta inexistente.
          expect(codes.filter((c) => c === 401)).toHaveLength(5);
          expect(codes.filter((c) => c === 429)).toHaveLength(15);
          expect(verify).toHaveBeenCalledTimes(5);
        });
      } finally {
        verify.mockRestore();
      }
    });
  });

  describe('refresh rotativo', () => {
    it('rota: el refresh nuevo sirve y el access token nuevo funciona', async () => {
      const user = await createSeller();
      const first = await loginOk(user.username);
      const res = await refresh(first.refresh);
      expect(res.statusCode).toBe(200);
      const next = res.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;
      expect(next).not.toBe(first.refresh);
      expect(
        (await get('/api/v1/auth/me', res.json<{ accessToken: string }>().accessToken)).statusCode,
      ).toBe(200);
      expect((await refresh(next)).statusCode).toBe(200);
    });

    it('reutilizar un refresh ya usado revoca la sesión entera y deja el evento', async () => {
      const user = await createSeller();
      const first = await loginOk(user.username);
      const rotated = await refresh(first.refresh);
      const next = rotated.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;
      const newAccess = rotated.json<{ accessToken: string }>().accessToken;

      // Alguien presenta el refresh viejo.
      const reuse = await refresh(first.refresh);
      expect(reuse.statusCode).toBe(401);
      expect(reuse.cookies.find((c) => c.name === REFRESH_COOKIE)?.value).toBe('');

      const [session] = await q<{ id: string; revoked_reason: string }>(
        'select id, revoked_reason from auth_session where user_id = $1',
        [user.id],
      );
      expect(session!.revoked_reason).toBe('REFRESH_REUSE');
      const [event] = await q<{ category: string; actor_user_id: string }>(
        "select category, actor_user_id from audit_event where action = 'auth.refresh_reuse_detected' and entity_id = $1",
        [session!.id],
      );
      expect(event).toEqual({ category: 'security', actor_user_id: user.id });

      // Toda la familia cae: el refresh nuevo y los access tokens de la sesión.
      expect((await refresh(next)).statusCode).toBe(401);
      expect((await get('/api/v1/auth/me', newAccess)).statusCode).toBe(401);
      expect((await get('/api/v1/auth/me', first.token)).statusCode).toBe(401);
    });

    it('dos refresh en paralelo con el mismo token: uno rota y el otro cuenta como reutilización', async () => {
      const user = await createSeller();
      const { refresh: value } = await loginOk(user.username);
      const [a, b] = await Promise.all([refresh(value), refresh(value)]);
      // El UPDATE condicional (used_at IS NULL) deja pasar a uno solo; el segundo espera el bloqueo
      // de la fila, ya no la encuentra libre y se trata como reutilización: se revoca la sesión.
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 401]);
      const winner = a.statusCode === 200 ? a : b;
      const winnerRefresh = winner.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;

      const [session] = await q<{ id: string; revoked_reason: string }>(
        'select id, revoked_reason from auth_session where user_id = $1',
        [user.id],
      );
      expect(session!.revoked_reason).toBe('REFRESH_REUSE');
      // Nunca se emiten dos refresh válidos desde el mismo: solo el original y uno nuevo.
      const tokens = await q<{ n: number }>(
        'select count(*)::int as n from refresh_token where session_id = $1',
        [session!.id],
      );
      expect(tokens[0]!.n).toBe(2);
      const events = await q<{ n: number }>(
        "select count(*)::int as n from audit_event where action = 'auth.refresh_reuse_detected' and entity_id = $1",
        [session!.id],
      );
      expect(events[0]!.n).toBe(1);
      // Y el refresh que ganó ya no sirve: la sesión entera quedó revocada.
      expect((await refresh(winnerRefresh)).statusCode).toBe(401);
    });

    it('sin Origin o con un Origin no permitido: 403; sin cookie o con una inventada: 401', async () => {
      const user = await createSeller();
      const { refresh: value } = await loginOk(user.username);
      expect((await refresh(value, nextIp(), null)).statusCode).toBe(403);
      expect((await refresh(value, nextIp(), 'https://evil.example')).statusCode).toBe(403);
      expect((await refresh(undefined)).statusCode).toBe(401);
      expect((await refresh('inventado')).statusCode).toBe(401);
      // El refresh legítimo no se consumió con los intentos rechazados.
      expect((await refresh(value)).statusCode).toBe(200);
    });
  });

  describe('guard global', () => {
    it('sin token, con un token manipulado o con basura: 401', async () => {
      const user = await createSeller();
      const { token } = await loginOk(user.username);
      expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
      const [h, p, s] = token.split('.');
      const forged = Buffer.from(
        JSON.stringify({ ...JSON.parse(Buffer.from(p!, 'base64url').toString()), pv: 999 }),
      ).toString('base64url');
      expect((await get('/api/v1/auth/me', `${h}.${forged}.${s}`)).statusCode).toBe(401);
      expect((await get('/api/v1/auth/me', 'basura')).statusCode).toBe(401);
    });

    it('una sesión cerrada, vencida, inactiva o de un usuario desactivado da 401', async () => {
      const check = async (mutate: (userId: string) => Promise<unknown>) => {
        const user = await createSeller();
        const { token } = await loginOk(user.username);
        expect((await get('/api/v1/auth/me', token)).statusCode).toBe(200);
        await mutate(user.id);
        expect((await get('/api/v1/auth/me', token)).statusCode).toBe(401);
      };
      await check((id) =>
        q(
          "update auth_session set revoked_at = now(), revoked_reason = 'LOGOUT' where user_id = $1",
          [id],
        ),
      );
      await check((id) =>
        q(
          "update auth_session set absolute_expires_at = now() - interval '1 second' where user_id = $1",
          [id],
        ),
      );
      await check((id) =>
        q(
          "update auth_session set last_seen_at = now() - interval '31 minutes' where user_id = $1",
          [id],
        ),
      );
      await check((id) => q("update app_user set status = 'DISABLED' where id = $1", [id]));
    });

    it('un cambio de permisos (perm_version) invalida el token en el siguiente request; el refresh emite uno nuevo', async () => {
      const user = await createSeller();
      const { token, refresh: value } = await loginOk(user.username);
      await q('update app_user set perm_version = perm_version + 1 where id = $1', [user.id]);
      expect((await get('/api/v1/auth/me', token)).statusCode).toBe(401);
      const res = await refresh(value);
      expect(res.statusCode).toBe(200);
      expect(
        (await get('/api/v1/auth/me', res.json<{ accessToken: string }>().accessToken)).statusCode,
      ).toBe(200);
    });
  });

  describe('sesiones', () => {
    it('logout cierra la sesión actual; logout-all, todas, y deja el evento', async () => {
      const user = await createSeller();
      const a = await loginOk(user.username);
      const b = await loginOk(user.username);
      const list = await get('/api/v1/auth/sessions', a.token);
      expect(list.json<{ sessions: { current: boolean }[] }>().sessions).toHaveLength(2);

      const out = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${a.token}` },
      });
      expect(out.statusCode).toBe(204);
      expect((await get('/api/v1/auth/me', a.token)).statusCode).toBe(401);
      expect((await get('/api/v1/auth/me', b.token)).statusCode).toBe(200);

      const c = await loginOk(user.username);
      const all = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout-all',
        headers: { authorization: `Bearer ${c.token}` },
      });
      expect(all.statusCode).toBe(204);
      expect((await get('/api/v1/auth/me', b.token)).statusCode).toBe(401);
      expect((await refresh(b.refresh)).statusCode).toBe(401);
      expect(await auditActions(user.id)).toContain('auth.logout_all');
    });

    const activeBranch = (token: string, payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/active-branch',
        headers: { authorization: `Bearer ${token}` },
        payload,
      });

    it('active-branch: el código de una sucursal asignada la deja activa', async () => {
      const user = await createSeller();
      const { token } = await loginOk(user.username);
      const res = await activeBranch(token, { branchCode: DEV_SEED.branches[1].code });
      expect(res.statusCode).toBe(200);
      const me = await get('/api/v1/auth/me', res.json<{ accessToken: string }>().accessToken);
      expect(me.json()).toMatchObject({ activeBranchId: DEV_SEED.branches[1].id });
    });

    it('active-branch: una sucursal no asignada y una inexistente dan el mismo 404', async () => {
      const user = await createSeller();
      const { token } = await loginOk(user.username);
      const unassigned = await activeBranch(token, { branchCode: DEV_SEED.branches[2].code });
      const missing = await activeBranch(token, { branchCode: 'NO-EXISTE' });
      expect(unassigned.statusCode).toBe(404);
      expect(missing.statusCode).toBe(404);
      const shape = (r: typeof missing) => {
        const { code, message } = r.json<{ error: { code: string; message: string } }>().error;
        return { code, message };
      };
      expect(shape(unassigned)).toEqual(shape(missing));
    });

    it('active-branch: ya no acepta un branchId', async () => {
      const user = await createSeller();
      const { token } = await loginOk(user.username);
      const res = await activeBranch(token, { branchId: DEV_SEED.branches[1].id });
      expect(res.statusCode).toBe(422);
    });
  });

  describe('IP del cliente detrás del proxy (TRUST_PROXY)', () => {
    const attemptIps = async (username: string) =>
      (
        await q<{ ip: string }>(
          'select host(ip) as ip from login_attempt where username_attempted = $1',
          [username],
        )
      ).map((r) => r.ip);

    it('un X-Forwarded-For falseado sin pasar por el proxy no cambia la IP del retraso', async () => {
      const user = await createSeller();
      const attacker = nextIp();
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) {
        const res = await login({ username: user.username, password: WRONG }, attacker, {
          'x-forwarded-for': `203.0.113.${i + 1}`,
        });
        codes.push(res.statusCode);
      }
      // Cada intento cuenta para el mismo par (cuenta + IP real): el 4.º tiene que esperar.
      expect(codes).toEqual([401, 401, 401, 429]);
      expect(new Set(await attemptIps(user.username))).toEqual(new Set([attacker]));
    });

    it('un X-Forwarded-For falseado no esquiva el rate limit', async () => {
      const attacker = nextIp();
      const codes: number[] = [];
      for (let i = 0; i < 21; i++) {
        const res = await login({ username: `nadie-xff-${i}`, password: WRONG }, attacker, {
          'x-forwarded-for': `198.51.100.${i + 1}`,
        });
        codes.push(res.statusCode);
      }
      expect(codes[20]).toBe(429);
    });

    it('a través del proxy cuenta la IP que agregó el proxy, no la que inventó el cliente', async () => {
      const user = await createSeller();
      const client = nextIp();
      // El cliente manda "203.0.113.9"; nuestro proxy agrega la IP real al final.
      await login({ username: user.username, password: WRONG }, PROXY_IP, {
        'x-forwarded-for': `203.0.113.9, ${client}`,
      });
      expect(await attemptIps(user.username)).toEqual([client]);
    });
  });

  describe('rate limit de ráfagas en /auth/*', () => {
    it('más de 20 solicitudes en 10 s desde una IP: 429 con el formato de error de la API', async () => {
      const ip = nextIp();
      const codes: number[] = [];
      // Un usuario distinto en cada intento: este test mide las ráfagas, no el retraso por cuenta.
      for (let i = 0; i < 21; i++) {
        codes.push((await login({ username: `nadie-rl-${i}`, password: WRONG }, ip)).statusCode);
      }
      expect(codes.slice(0, 20).every((c) => c === 401)).toBe(true);
      expect(codes[20]).toBe(429);
      const limited = await login({ username: 'nadie', password: WRONG }, ip);
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBeDefined();
      expect(limited.json()).toMatchObject({ error: { code: 'TOO_MANY_REQUESTS' } });
      // Otra IP no se ve afectada.
      expect((await login({ username: 'nadie', password: WRONG }, nextIp())).statusCode).toBe(401);
    });
  });

  describe('secretos fuera de los logs', () => {
    it('ni la contraseña, ni el access token, ni el refresh, ni la cookie aparecen en el log', async () => {
      const user = await createSeller();
      logLines.length = 0;
      const { token, refresh: value } = await loginOk(user.username);
      const rotated = await refresh(value);
      const next = rotated.cookies.find((c) => c.name === REFRESH_COOKIE)!.value;
      await get('/api/v1/auth/me', token);
      await login({ username: user.username, password: WRONG }, nextIp());

      const log = logLines.join('\n');
      expect(log.length).toBeGreaterThan(0);
      for (const secret of [PASSWORD, WRONG, token, value, next]) {
        expect(log).not.toContain(secret);
      }
      expect(log).not.toContain(REFRESH_COOKIE + '=');
    });
  });

  describe('organización', () => {
    it('con una sola se resuelve sola; con más de una y sin código, el 401 de siempre (ADR-039)', async () => {
      const user = await createSeller();
      await q("insert into organization (name, slug) values ('Otra tienda', 'otra')");
      try {
        const missing = await login({ username: user.username, password: PASSWORD }, nextIp());
        expect(missing.statusCode).toBe(401);
        expect(missing.json()).toMatchObject({ error: { code: 'LOGIN_FAILED' } });
        const ok = await login(
          { username: user.username, password: PASSWORD, organization: 'demo' },
          nextIp(),
        );
        expect(ok.statusCode).toBe(200);
        // La cuenta no existe en la otra organización: mismo 401 de siempre.
        const other = await login(
          { username: user.username, password: PASSWORD, organization: 'otra' },
          nextIp(),
        );
        expect(other.statusCode).toBe(401);
      } finally {
        await q(
          "delete from login_attempt where organization_id = (select id from organization where slug = 'otra')",
        );
        await q("delete from organization where slug = 'otra'");
      }
    });
  });
});
