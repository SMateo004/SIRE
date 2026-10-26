import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createLogger } from './infra/logging/index.js';

describe('aplicación contra PostgreSQL real', () => {
  let db: TestDatabase;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    db = await startTestDatabase();
    app = await createApp(
      {
        nodeEnv: 'test',
        isProduction: false,
        host: '127.0.0.1',
        port: 0,
        logLevel: 'silent',
        databaseUrl: db.url('app_rw'),
      },
      createLogger({ logLevel: 'silent' }),
    );
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await db?.container.stop();
  });

  it('GET /health/ready responde 200 con la base disponible (como app_rw)', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', checks: { database: 'up' } });
  });
});
