import 'reflect-metadata';
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Test } from '@nestjs/testing';
import { configureApp, createAdapter, createApp } from './app.js';
import { AppModule } from './app.module.js';
import type { AppConfig } from './infra/config/index.js';
import { Public, ZodPipe } from './infra/http/index.js';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, PinoNestLogger } from './infra/logging/index.js';
import { testAppConfig } from './testing/app-config.js';

// Base inalcanzable: estos tests no necesitan PostgreSQL (el caso "up" está en app.int.test.ts).
const config: AppConfig = testAppConfig({ logLevel: 'error' });

const echoBody = z.strictObject({ name: z.string().min(1), qty: z.number().int().positive() });

// Rutas de prueba sin token: este archivo prueba la capa HTTP, no la autenticación.
@Public()
@Controller('test')
class TestController {
  @Get('boom')
  boom(): never {
    throw new Error('detalle interno: SELECT * FROM app_user WHERE password_hash = ...');
  }

  @Post('echo')
  echo(@Body(new ZodPipe(echoBody)) body: z.infer<typeof echoBody>) {
    return body;
  }
}

@Module({ controllers: [TestController] })
class TestModule {}

describe('aplicación HTTP', () => {
  let app: NestFastifyApplication;
  const logLines: string[] = [];

  beforeAll(async () => {
    const stream = new Writable({
      write(chunk: Buffer, _e, done) {
        logLines.push(chunk.toString());
        done();
      },
    });
    // Módulo real + un controlador de prueba, configurado con la misma función que producción.
    const logger = createLogger(config, stream);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config, logger), TestModule],
    }).compile();
    app = await configureApp(
      moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger), {
        logger: new PinoNestLogger(logger),
      }),
      logger,
    );
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health/live responde 200 fuera de /api/v1 y devuelve X-Request-Id', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('GET /health/ready responde 503 sin detalles internos si la base no responde', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable', checks: { database: 'down' } });
  });

  it('respeta un X-Request-Id entrante seguro y reemplaza uno inseguro', async () => {
    const ok = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'abc-123' },
    });
    expect(ok.headers['x-request-id']).toBe('abc-123');

    const bad = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'a\nb<script>' },
    });
    expect(bad.headers['x-request-id']).not.toBe('a\nb<script>');
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('las rutas de negocio viven bajo /api/v1', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/test/echo',
      payload: { name: 'a', qty: 1 },
    });
    expect(res.statusCode).toBe(201);
    const unprefixed = await app.inject({ method: 'POST', url: '/test/echo', payload: {} });
    expect(unprefixed.statusCode).toBe(404);
  });

  it('un error no controlado devuelve 500 genérico, sin traza ni detalle; la traza queda en el log', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/test/boom' });
    expect(res.statusCode).toBe(500);
    const body = res.json<{ error: Record<string, unknown> }>();
    expect(body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error interno del servidor',
        requestId: res.headers['x-request-id'],
      },
    });
    expect(res.body).not.toMatch(/SELECT|password_hash|stack|at /);
    expect(logLines.join('')).toContain('detalle interno');
  });

  it('una ruta inexistente devuelve 404 con el formato de error, sin repetir la ruta', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/no-existe-xyz' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    });
    expect(res.body).not.toContain('no-existe-xyz');
  });

  it('valida la entrada con zod: 422 con la lista de problemas y campos desconocidos rechazados', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/test/echo',
      payload: { name: '', qty: -1, isAdmin: true },
    });
    expect(res.statusCode).toBe(422);
    const issues = res.json<{ error: { issues: { path: string }[] } }>().error.issues;
    expect(issues.map((i) => i.path).sort()).toEqual(['', 'name', 'qty']);
  });

  it('JSON mal formado devuelve 400 con el formato de error', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/test/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{"name": "a",',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'BAD_REQUEST', message: 'Solicitud inválida' },
    });
  });

  it('publica el documento OpenAPI en /api/docs fuera de producción', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/docs' });
    expect(res.statusCode).toBe(200);
    const doc = res.json<{ openapi: string; paths: Record<string, Record<string, unknown>> }>();
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/health/live', '/health/ready']),
    );
    expect(doc.paths['/health/ready']).toHaveProperty('get.responses.503');
  });
});

describe('aplicación HTTP en producción', () => {
  it('no publica /api/docs', async () => {
    // En producción la llave de firma es obligatoria (ADR-005).
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const signingKey = {
      kid: 'k-test',
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    };
    const app = await createApp(
      {
        ...config,
        nodeEnv: 'production',
        isProduction: true,
        auth: { ...config.auth, signingKey, allowEphemeralKey: false },
        // Y las llaves del 2FA (ADR-020 §3, ADR-025 §1).
        mfa: {
          encryption: { current: { id: 'e-test', key: randomBytes(32) } },
          recoveryHmac: { current: { id: 'h-test', key: randomBytes(32) } },
        },
      },
      createLogger({ logLevel: 'silent' }),
    );
    try {
      await app.getHttpAdapter().getInstance().ready();
      const res = await app.inject({ method: 'GET', url: '/api/docs' });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

// PD-19: con WEB_ROOT, la misma aplicación sirve la web. Las rutas de NestJS siguen respondiendo, y
// una ruta de la API que no existe es el 404 en JSON de la API, nunca la web.
describe('aplicación HTTP con la web servida desde la API', () => {
  let app: NestFastifyApplication;
  let root: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'sisrep-web-app-'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>SIS REP</title>');
    const logger = createLogger(config);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config, logger), TestModule],
    }).compile();
    app = await configureApp(
      moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger), {
        logger: new PinoNestLogger(logger),
      }),
      logger,
      { webRoot: root },
    );
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('la web, la salud y una ruta de la API en el mismo origen', async () => {
    const page = await app.inject({ method: 'GET', url: '/venta' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>SIS REP</title>');
    expect((await app.inject({ method: 'GET', url: '/health/live' })).json()).toEqual({
      status: 'ok',
    });
    const echo = await app.inject({
      method: 'POST',
      url: '/api/v1/test/echo',
      payload: { name: 'filtro', qty: 2 },
    });
    expect(echo.statusCode).toBe(201);
  });

  it('una ruta de la API que no existe es el 404 de la API, en JSON', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/no-existe' });
    expect(res.statusCode).toBe(404);
    expect(typeof res.json<{ error: { code: unknown } }>().error.code).toBe('string');
  });
});
