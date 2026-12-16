import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { createApp } from '../app.js';
import { createPlatformAdmin } from '../cli/platform-admin-core.js';
import { createLogger } from '../infra/logging/index.js';
import { testAppConfig } from './app-config.js';
import { secretFromUri, totpNow } from './mfa-client.js';

// Plataforma de punta a punta sobre una base vacía: el admin supremo se crea como en el servidor
// (create-platform-admin) y las tiendas, por la API.

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface TokenBody {
  accessToken: string;
  scope: string;
  kind: 'platform' | 'store';
}

export interface PlatformSession {
  token: string;
  username: string;
  password: string;
  secret: Buffer;
  recoveryCodes: string[];
  otpauthUri: string;
  cookie: string;
}

export interface CreatedStore {
  id: string;
  slug: string;
  adminUsername: string;
  temporaryPassword: string;
}

export const newPassword = () => `prueba-${randomBytes(12).toString('base64url')}`;
const refreshCookie = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.find((c) => c.name === '__Secure-sisrep_rt')?.value ?? '';

export function usePlatformFixture() {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let ipSeq = 0;
  let seq = 0;
  const nextIp = () => `10.70.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

  const f = {
    app: undefined as unknown as NestFastifyApplication,
    get db() {
      return conn.db;
    },
    q: async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
      (await conn.pool.query(text, values)).rows as T[],
    request: (
      method: Method,
      url: string,
      token?: string,
      payload?: Record<string, unknown>,
      headers: Record<string, string> = {},
      ip = nextIp(),
    ) =>
      f.app.inject({
        method,
        url: `/api/v1${url}`,
        remoteAddress: ip,
        headers: { ...(token && { authorization: `Bearer ${token}` }), ...headers },
        ...(payload !== undefined && { payload }),
      }),
    loginRaw: (username: string, password: string, organization?: string) =>
      f.request('POST', '/auth/login', undefined, {
        username,
        password,
        ...(organization !== undefined && { organization }),
      }),
    login: async (username: string, password: string, organization?: string) => {
      const res = await f.loginRaw(username, password, organization);
      expect(res.statusCode, res.body).toBe(200);
      return { ...res.json<TokenBody>(), cookie: refreshCookie(res) };
    },
    refresh: (cookie: string) =>
      f.request('POST', '/auth/refresh', undefined, undefined, {
        origin: 'http://localhost:8080',
        cookie: `__Secure-sisrep_rt=${cookie}`,
      }),
    /** Cambia la temporal de un admin de plataforma y devuelve el token para enrolar el 2FA. */
    platformFirstLogin: async (username: string, temporaryPassword: string) => {
      const first = await f.login(username, temporaryPassword);
      expect(first).toMatchObject({ scope: 'password_change', kind: 'platform' });
      const password = newPassword();
      const changed = await f.request('POST', '/plataforma/auth/password', first.accessToken, {
        currentPassword: temporaryPassword,
        newPassword: password,
      });
      expect(changed.statusCode, changed.body).toBe(200);
      return {
        enrollToken: changed.json<TokenBody>().accessToken,
        password,
        cookie: refreshCookie(changed),
      };
    },
    enrollPlatform: async (enrollToken: string) => {
      const enroll = await f.request('POST', '/plataforma/auth/mfa/enroll', enrollToken);
      expect(enroll.statusCode, enroll.body).toBe(200);
      const { otpauthUri } = enroll.json<{ otpauthUri: string }>();
      const secret = secretFromUri(otpauthUri);
      const confirm = await f.request('POST', '/plataforma/auth/mfa/enroll/confirm', enrollToken, {
        code: totpNow(secret),
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      const body = confirm.json<TokenBody & { recoveryCodes: string[] }>();
      return { token: body.accessToken, recoveryCodes: body.recoveryCodes, secret, otpauthUri };
    },
    /** Un admin de plataforma nuevo, con contraseña cambiada y 2FA enrolado. */
    platform: async (): Promise<PlatformSession> => {
      const username = `supremo${++seq}`;
      const { temporaryPassword } = await createPlatformAdmin(conn.db, {
        username,
        fullName: 'Dueño de la plataforma',
      });
      const first = await f.platformFirstLogin(username, temporaryPassword);
      const enrolled = await f.enrollPlatform(first.enrollToken);
      return { ...enrolled, username, password: first.password, cookie: first.cookie };
    },
    createStore: async (token: string, slug = `tienda-${++seq}`): Promise<CreatedStore> => {
      const res = await f.request('POST', '/plataforma/tiendas', token, {
        name: `Repuestos ${slug}`,
        slug,
        admin: { username: 'jefe', fullName: 'Jefe de tienda' },
      });
      expect(res.statusCode, res.body).toBe(201);
      const body = res.json<{
        store: { id: string; slug: string };
        admin: { username: string };
        temporaryPassword: string;
      }>();
      return {
        id: body.store.id,
        slug: body.store.slug,
        adminUsername: body.admin.username,
        temporaryPassword: body.temporaryPassword,
      };
    },
    /** El admin de la tienda por el camino real: cambia la temporal y enrola su 2FA. */
    storeAdmin: async (store: CreatedStore) => {
      const password = newPassword();
      const first = await f.login(store.adminUsername, store.temporaryPassword, store.slug);
      expect(first.scope).toBe('password_change');
      const changed = await f.request('POST', '/auth/password', first.accessToken, {
        currentPassword: store.temporaryPassword,
        newPassword: password,
      });
      expect(changed.statusCode, changed.body).toBe(200);
      const enrollToken = changed.json<TokenBody>().accessToken;
      const enroll = await f.request('POST', '/auth/mfa/enroll', enrollToken);
      expect(enroll.statusCode, enroll.body).toBe(200);
      const { otpauthUri } = enroll.json<{ otpauthUri: string }>();
      const secret = secretFromUri(otpauthUri);
      const confirm = await f.request('POST', '/auth/mfa/enroll/confirm', enrollToken, {
        code: totpNow(secret),
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      return {
        token: confirm.json<TokenBody>().accessToken,
        password,
        secret,
        otpauthUri,
        cookie: refreshCookie(changed),
      };
    },
    errorCode: (res: { json: <T>() => T }) => res.json<{ error: { code: string } }>().error.code,
  };

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    const config = testAppConfig({ databaseUrl: tdb.url('app_rw') });
    f.app = await createApp(config, createLogger(config));
    await f.app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await f.app?.close();
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  return f;
}
