import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp, createAdapter } from '../app.js';
import { AppModule } from '../app.module.js';
import { PasswordHasher } from '../infra/crypto/index.js';
import { createLogger, PinoNestLogger } from '../infra/logging/index.js';
import { testAppConfig } from '../testing/app-config.js';
import { enrollMfa } from '../testing/mfa-client.js';
import { createUser, CreateUserError } from './create-user-core.js';
import { DEV_SEED, seedDev } from './seed-dev.js';

// B6-20: los casos restantes de create-user, y el recorrido de un ADMIN nuevo por HTTP.
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;
const NEW_PASSWORD = `llanta-azul-${randomBytes(9).toString('base64url')}`;
const ORG = DEV_SEED.organization.slug;
const SC1 = DEV_SEED.branches[1].code;

describe('create-user: casos restantes', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let app: NestFastifyApplication;
  const hasher = new PasswordHasher();
  let ip = 0;
  const nextIp = () => `10.80.0.${++ip}`;

  const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
    (await conn.pool.query(text, values)).rows as T[];
  const userCount = async () =>
    Number((await q<{ n: string }>('select count(*) as n from app_user'))[0]!.n);
  const login = (username: string, password: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: nextIp(),
      payload: { username, password, organization: ORG },
    });
  const input = (username: string, role: string, branch?: string) => ({
    username,
    fullName: 'Empleado de prueba',
    role,
    organization: ORG,
    ...(branch !== undefined && { branch }),
  });

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    await seedDev(conn.db, { nodeEnv: 'test', allow: true, password: PASSWORD }, hasher);
    const [org] = await q<{ id: string }>(
      "insert into organization (name, slug) values ('Sin admin', 'sin-admin') returning id",
    );
    await q("insert into branch (organization_id, code, name) values ($1, 'AJ1', 'Ajena')", [
      org!.id,
    ]);
    const config = testAppConfig({ databaseUrl: tdb.url('app_rw') });
    const logger = createLogger(config);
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
  });

  afterAll(async () => {
    await app?.close();
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  it('la temporal vencida ya no entra', async () => {
    const result = await createUser(conn.db, input('vencida', 'Vendedor', SC1), hasher);
    expect((await login('vencida', result.temporaryPassword)).statusCode).toBe(200);
    await q("update app_user set password_expires_at = now() - interval '1 minute' where id = $1", [
      result.userId,
    ]);
    expect((await login('vencida', result.temporaryPassword)).statusCode).toBe(401);
  });

  it.each([
    ['un rol inexistente', input('malo1', 'NoExiste', SC1), /no existe/],
    ['una sucursal inexistente', input('malo2', 'Vendedor', 'NOPE'), /no existe/],
    ['una sucursal de otra organización', input('malo3', 'Vendedor', 'AJ1'), /no existe/],
    ['un rol de sucursal sin --branch', input('malo4', 'Vendedor'), /--branch/],
  ])('rechaza %s sin escribir nada', async (_case, data, message) => {
    const before = await userCount();
    const attempt = createUser(conn.db, data, hasher);
    await expect(attempt).rejects.toThrow(CreateUserError);
    await expect(attempt).rejects.toThrow(message);
    expect(await userCount()).toBe(before);
  });

  it('rechaza --branch con un rol de organización', async () => {
    const before = await userCount();
    await expect(
      createUser(conn.db, { ...input('malo5', 'ADMIN', SC1), confirm: true }, hasher),
    ).rejects.toThrow(/quita --branch/);
    expect(await userCount()).toBe(before);
  });

  it('sin un ADMIN activo remite a create-admin', async () => {
    await expect(
      createUser(
        conn.db,
        {
          username: 'huerfano',
          fullName: 'Sin admin',
          role: 'Vendedor',
          organization: 'sin-admin',
        },
        hasher,
      ),
    ).rejects.toThrow(/create-admin/);
  });

  it('el ADMIN nuevo pasa por cambio de contraseña y enrolamiento antes de full', async () => {
    const result = await createUser(
      conn.db,
      { ...input('admin2', 'ADMIN'), confirm: true },
      hasher,
    );
    const first = await login('admin2', result.temporaryPassword);
    expect(first.json()).toMatchObject({ scope: 'password_change' });
    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      remoteAddress: nextIp(),
      headers: { authorization: `Bearer ${first.json<{ accessToken: string }>().accessToken}` },
      payload: { currentPassword: result.temporaryPassword, newPassword: NEW_PASSWORD },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ scope: 'mfa_enroll' });
    const enrolled = await enrollMfa(
      app,
      changed.json<{ accessToken: string }>().accessToken,
      nextIp(),
    );
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${enrolled.token}` },
    });
    expect(me.json()).toMatchObject({ scope: 'full' });
  });
});
