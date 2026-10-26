import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import {
  type ErrorResponse,
  errorCodeFor,
  errorMessageFor,
  INTERNAL_ERROR_MESSAGE,
  ValidationError,
} from './errors.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<FastifyRequest>();
    const reply = ctx.getResponse<FastifyReply>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;

    const body: ErrorResponse = {
      error: {
        code: errorCodeFor(status),
        message: errorMessageFor(status),
        requestId: String(request.id),
      },
    };
    if (exception instanceof ValidationError) {
      body.error.issues = exception.issues;
    }

    if (status >= 500) {
      // La traza completa queda solo en el log del servidor, ligada al requestId.
      this.logger.error({ err: exception, requestId: request.id }, INTERNAL_ERROR_MESSAGE);
    }

    void reply.status(status).send(body);
  }
}
