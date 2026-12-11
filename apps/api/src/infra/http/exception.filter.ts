import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import {
  type ErrorResponse,
  errorCodeFor,
  errorMessageFor,
  INTERNAL_ERROR_MESSAGE,
  PublicHttpError,
  ValidationError,
} from './errors.js';

// Errores de Fastify o de sus plugins (ej. @fastify/rate-limit) traen su propio statusCode 4xx.
// Se respeta; cualquier otro error sin estado es un 500.
function clientErrorStatus(exception: unknown): number | undefined {
  const statusCode = (exception as { statusCode?: unknown } | null)?.statusCode;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
    ? statusCode
    : undefined;
}

// Errores 500 desde que arrancó el proceso: cada línea de error lleva el número, y pnpm estado cuenta
// las líneas de los últimos días (docs/monitoreo.md).
let serverErrorCount = 0;
export const serverErrors = (): number => serverErrorCount;

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<FastifyRequest>();
    const reply = ctx.getResponse<FastifyReply>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : (clientErrorStatus(exception) ?? 500);

    const body: ErrorResponse = {
      error: {
        code: errorCodeFor(status),
        message: errorMessageFor(status),
        requestId: String(request.id),
      },
    };
    if (exception instanceof PublicHttpError) {
      body.error.code = exception.code;
      body.error.message = exception.publicMessage;
    }
    // Un error que dice cuándo reintentar (ej. LOGIN_THROTTLED, ADR-023) lleva Retry-After.
    const retryAfter = (exception as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds;
    if (typeof retryAfter === 'number' && retryAfter > 0) {
      void reply.header('retry-after', String(Math.ceil(retryAfter)));
    }
    if (exception instanceof ValidationError) {
      body.error.issues = exception.issues;
    }

    if (status >= 500) {
      // La traza completa queda solo en el log del servidor, ligada al requestId.
      serverErrorCount += 1;
      this.logger.error(
        { err: exception, requestId: request.id, errorCount: serverErrorCount },
        INTERNAL_ERROR_MESSAGE,
      );
    }

    // Una ruta que declara otro Content-Type (la impresión en HTML) ya lo dejó puesto: el error es JSON.
    void reply.status(status).type('application/json; charset=utf-8').send(body);
  }
}
