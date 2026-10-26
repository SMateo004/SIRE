import { Global, Module } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseHealth } from '../../infra/database/index.js';
import { HealthModule } from './index.js';

// El módulo aislado, con la base simulada. La app completa se prueba en src/app*.test.ts.
describe('HealthModule', () => {
  let app: NestFastifyApplication;
  let databaseUp = true;

  beforeAll(async () => {
    // Sustituye al DatabaseModule global real.
    @Global()
    @Module({
      providers: [
        { provide: DatabaseHealth, useValue: { isUp: () => Promise.resolve(databaseUp) } },
      ],
      exports: [DatabaseHealth],
    })
    class FakeDatabaseModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [FakeDatabaseModule, HealthModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health/live responde 200 con status ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/live' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET /health/ready responde 200 si la base está arriba y 503 si no', async () => {
    databaseUp = true;
    const up = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toEqual({ status: 'ok', checks: { database: 'up' } });

    databaseUp = false;
    const down = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(down.statusCode).toBe(503);
    expect(down.json()).toEqual({ status: 'unavailable', checks: { database: 'down' } });
  });
});
