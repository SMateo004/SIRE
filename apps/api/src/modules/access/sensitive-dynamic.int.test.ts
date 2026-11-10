import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { DEV_SEED, seedDev } from '../../cli/seed-dev.js';
import { PasswordHasher } from '../../infra/crypto/index.js';
import { listRoutes, RequirePermission, SensitiveFields } from '../../infra/http/index.js';
import { createLogger, PinoNestLogger } from '../../infra/logging/index.js';
import { ApiDoc } from '../../infra/openapi/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { enrollMfa } from '../../testing/mfa-client.js';
import { sensitiveKeysIn } from '../../testing/sensitive-audit.js';

// B6-14: el barrido dinámico. Hoy ninguna ruta real tiene campos de costo: el mecanismo se prueba
// con rutas solo de test, y el HITO 4 lo cumple con productos reales (ADR-006).
const PASSWORD = `prueba-${randomBytes(12).toString('base64url')}`;
const NEW_PASSWORD = `llanta-azul-${randomBytes(9).toString('base64url')}`;
const PROBE = '/api/v1/solo-test-barrido';
const LEAK = 'solo-test-fuga';

const costly = () => ({
  name: 'Filtro',
  unitCost: '10.00',
  lines: [{ sku: 'A', margin: '0.20' }],
});

const responseSchema = z.object({
  name: z.string(),
  unitCost: z.string().optional(),
  lines: z.array(z.object({ sku: z.string(), margin: z.string().optional() })),
});

@Controller('solo-test-barrido')
class SweepProbeController {
  @Get()
  @RequirePermission('stock.ver')
  @SensitiveFields('producto.ver_costo', ['unitCost'])
  @SensitiveFields('margen.ver', ['margin'])
  @ApiDoc({ summary: 'x', responses: { 200: { description: 'x', schema: responseSchema } } })
  route() {
    return costly();
  }
}

// Sin @SensitiveFields: demuestra que el barrido encuentra una fuga real.
@Controller(LEAK)
class LeakProbeController {
  @Get()
  @RequirePermission('stock.ver')
  route() {
    return costly();
  }
}

@Module({ controllers: [SweepProbeController, LeakProbeController] })
class SweepProbeModule {}

describe('barrido dinámico de cost* y margin* (B6-14)', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let app: NestFastifyApplication;
  const hasher = new PasswordHasher();
  let ip = 0;
  const nextIp = () => `10.70.0.${++ip}`;

  const get = (url: string, token: string) =>
    app.inject({
      method: 'GET',
      url,
      remoteAddress: nextIp(),
      headers: { authorization: `Bearer ${token}` },
    });

  async function login(username: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: nextIp(),
      payload: { username, password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  }

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    await seedDev(conn.db, { nodeEnv: 'test', allow: true, password: PASSWORD }, hasher);
    const config = testAppConfig({ databaseUrl: tdb.url('app_rw') });
    const logger = createLogger(config);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config, logger), SweepProbeModule],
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

  it('un empleado sin producto.ver_costo ni margen.ver no recibe esas claves en ninguna ruta GET', async () => {
    const seller = DEV_SEED.users[1].username;
    const { rows } = await conn.pool.query<{ permission_key: string }>(
      `select permission_key from role_permission where role_id = $1
       and permission_key in ('producto.ver_costo', 'margen.ver')`,
      [DEV_SEED.roles[1].id],
    );
    expect(rows).toEqual([]);

    const token = await login(seller);
    const routes = listRoutes(
      app.get(DiscoveryService, { strict: false }),
      app.get(MetadataScanner, { strict: false }),
    ).filter((route) => route.method === 'GET' && route.path !== LEAK);

    const visited: string[] = [];
    for (const route of routes) {
      // El documento OpenAPI describe los campos, no devuelve datos, y no existe en producción.
      if (route.path === 'api/docs') continue;
      // Una ruta GET con parámetros tiene que sumar aquí su dato sembrado antes de pasar el barrido.
      expect(route.path, 'GET con parámetro: agrega su dato al barrido').not.toContain(':');
      const prefix = route.path.startsWith('health/') ? '' : '/api/v1';
      const res = await get(`${prefix}/${route.path}`, token);
      expect(res.statusCode, route.label).toBeLessThan(500);
      expect(sensitiveKeysIn(res.json()), route.label).toEqual([]);
      visited.push(route.label);
    }
    expect(visited).toContain('GET solo-test-barrido');
    expect(visited).toContain('GET auth/me');
  });

  it('el campo no viaja: tampoco como nulo', async () => {
    const res = await get(PROBE, await login(DEV_SEED.users[1].username));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: 'Filtro', lines: [{ sku: 'A' }] });
  });

  it('el barrido encuentra una ruta que deja pasar los campos', async () => {
    const res = await get(`/api/v1/${LEAK}`, await login(DEV_SEED.users[1].username));
    expect(sensitiveKeysIn(res.json())).toEqual(['$.unitCost', '$.lines[0].margin']);
  });

  it('un ADMIN sí recibe los campos', async () => {
    // ADR-031: un ADMIN enrola desde la sesión en la que cambió su contraseña temporal.
    const admin = DEV_SEED.users[0].username;
    await conn.pool.query(
      "update app_user set status = 'PENDING_PASSWORD_CHANGE' where username = $1",
      [admin],
    );
    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      remoteAddress: nextIp(),
      headers: { authorization: `Bearer ${await login(admin)}` },
      payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
    });
    expect(changed.statusCode).toBe(200);
    const enrolled = await enrollMfa(
      app,
      changed.json<{ accessToken: string }>().accessToken,
      nextIp(),
    );
    const res = await get(PROBE, enrolled.token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(costly());
  });
});
