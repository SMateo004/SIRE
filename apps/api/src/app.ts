import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import { NestFactory } from '@nestjs/core';
import { Transform } from 'node:stream';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Logger } from 'pino';
import { AppModule } from './app.module.js';
import type { AppConfig } from './infra/config/index.js';
import {
  AllExceptionsFilter,
  errorCodeFor,
  errorMessageFor,
  genRequestId,
  REQUEST_ID_HEADER,
  requestContext,
  securityHeadersFor,
} from './infra/http/index.js';
import { createLogger, PinoNestLogger } from './infra/logging/index.js';
import { GLOBAL_PREFIX, UNPREFIXED_ROUTES } from './infra/openapi/index.js';
import { serveWebApp } from './infra/web/index.js';
import { IMPORT_FILE_CONTENT_TYPES, IMPORT_LIMITS } from './modules/catalog-import/index.js';

// Rutas que manejan contraseñas o tokens (ADR-024).
const CREDENTIAL_BODY_LIMIT = 8 * 1024;
// POST /importaciones: el único lugar que recibe un archivo crudo.
function isImportUploadRoute(url: string): boolean {
  return url.split('?')[0] === `/${GLOBAL_PREFIX}/importaciones`;
}

function isCredentialRoute(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return (
    path.startsWith(`/${GLOBAL_PREFIX}/auth/`) ||
    path.startsWith(`/${GLOBAL_PREFIX}/plataforma/auth/`) ||
    /\/(password|mfa)-reset$/.test(path)
  );
}

/** Confía en los `hops` proxies más cercanos, sin mirar sus direcciones. */
export function trustHops(hops: number) {
  return (_address: string, hop: number) => hop < hops;
}

export function createAdapter(
  logger: Logger,
  options: Pick<AppConfig, 'trustProxy'> = { trustProxy: false },
): FastifyAdapter {
  return new FastifyAdapter({
    loggerInstance: logger,
    // Detrás de Caddy, request.ip es la IP del cliente solo si se confía en el proxy (ADR-005 §4).
    // Con hops:N (PD-17) se confía en los N saltos más cercanos: el socket y los N-1 anteriores.
    trustProxy:
      typeof options.trustProxy === 'number' ? trustHops(options.trustProxy) : options.trustProxy,
    genReqId: genRequestId,
    requestIdLogLabel: 'requestId',
    // Límite global de cuerpo (SEC-09). El importador de Excel tendrá su propio límite.
    bodyLimit: 1024 * 1024,
  });
}

// Todo lo que se aplica sobre la aplicación ya creada. Los tests arman su propio módulo
// (con controladores de prueba) y pasan por esta misma función: prueban la configuración real.
export async function configureApp(
  app: NestFastifyApplication,
  logger: Logger,
  options: Pick<AppConfig, 'webRoot'> = { webRoot: null },
): Promise<NestFastifyApplication> {
  app.setGlobalPrefix(GLOBAL_PREFIX, { exclude: UNPREFIXED_ROUTES });
  app.useGlobalFilters(new AllExceptionsFilter(logger));
  app.enableShutdownHooks();

  // Antes de app.init(): los plugins tienen que existir cuando NestJS registra las rutas.
  await app.register(fastifyCookie);
  // Sin límite global (llega en 0B.9): solo las rutas que lo declaran con RouteConfig.
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: () => Object.assign(new Error('rate limit'), { statusCode: 429 }),
  });

  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', async (request, reply) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
  });
  // ADR-024 §2 y §8: las rutas que manejan credenciales tienen un cuerpo máximo de 8 KB (antes de
  // parsear) y sus respuestas nunca se guardan en caché.
  fastify.addHook('onRequest', (request, _reply, done) => {
    const length = Number(request.headers['content-length'] ?? 0);
    if (isCredentialRoute(request.url) && length > CREDENTIAL_BODY_LIMIT) {
      done(Object.assign(new Error('cuerpo demasiado grande'), { statusCode: 413 }));
      return;
    }
    done();
  });
  fastify.addHook('preParsing', (request, _reply, payload, done) => {
    if (!isCredentialRoute(request.url)) {
      done(null, payload);
      return;
    }
    // Sin Content-Length (envío por partes), se cuenta mientras llega.
    let received = 0;
    const limited = payload.pipe(
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          if (received > CREDENTIAL_BODY_LIMIT) {
            done(Object.assign(new Error('cuerpo demasiado grande'), { statusCode: 413 }));
            return;
          }
          done(null, chunk);
        },
      }),
    );
    done(null, limited);
  });
  fastify.addHook('onSend', (request, reply, payload, done) => {
    for (const [name, value] of Object.entries(securityHeadersFor(request.url))) {
      if (!reply.hasHeader(name)) void reply.header(name, value);
    }
    done(null, payload);
  });
  fastify.addHook('onSend', (request, reply, payload, done) => {
    if (isCredentialRoute(request.url)) void reply.header('cache-control', 'no-store');
    done(null, payload);
  });
  // Archivos del importador (IMP-18): llegan como cuerpo crudo (xlsx o CSV), con su propio límite
  // de 20 MB y solo en /importaciones. Fuera de esas rutas, estos tipos no se aceptan (415).
  fastify.addContentTypeParser(
    IMPORT_FILE_CONTENT_TYPES,
    { parseAs: 'buffer', bodyLimit: IMPORT_LIMITS.maxFileBytes },
    (request, body, done) => {
      if (!isImportUploadRoute(request.url)) {
        done(
          Object.assign(new Error('tipo de contenido no admitido'), { statusCode: 415 }),
          undefined,
        );
        return;
      }
      done(null, body);
    },
  );
  // Contexto de la petición para la auditoría (ADR-021 §3). Con callback, no async: el resto del
  // manejo corre dentro de run() y hereda el contexto.
  fastify.addHook('onRequest', (request, _reply, done) => {
    const userAgent = request.headers['user-agent'];
    requestContext.run(
      { requestId: request.id, ip: request.ip || null, userAgent: userAgent ?? null },
      done,
    );
  });
  // Errores que Fastify detecta antes de llegar a NestJS (JSON mal formado, cuerpo demasiado grande).
  fastify.setErrorHandler((error: { statusCode?: number }, request, reply) => {
    const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'Error no controlado en Fastify');
    void reply.status(status).send({
      error: {
        code: errorCodeFor(status),
        message: errorMessageFor(status),
        requestId: request.id,
      },
    });
  });

  // PD-19: con WEB_ROOT, la web se sirve desde esta misma API (un solo origen). Antes de init(), como
  // los demás plugins.
  if (options.webRoot) await serveWebApp(fastify, options.webRoot);

  await app.init();
  return app;
}

// La aplicación completa, tal como la arranca main.ts.
export async function createApp(
  config: AppConfig,
  logger: Logger = createLogger(config),
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(config, logger),
    createAdapter(logger, config),
    { logger: new PinoNestLogger(logger) },
  );
  return configureApp(app, logger, config);
}
