import { HttpException, HttpStatus } from '@nestjs/common';
import { z } from 'zod';

// Formato único de error de la API. Nunca incluye trazas, SQL ni mensajes internos.
export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export interface ValidationIssue {
  path: string;
  message: string;
}

export class ValidationError extends HttpException {
  constructor(readonly issues: ValidationIssue[]) {
    super('Datos inválidos', HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

// Error con un mensaje pensado para el cliente (ej. el del login rechazado). El filtro lo envía tal
// cual; el resto de los 4xx usan el mensaje genérico de su estado.
export class PublicHttpError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    readonly publicMessage: string,
  ) {
    super(publicMessage, status);
  }
}

const CODE_BY_STATUS: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_ERROR',
  429: 'TOO_MANY_REQUESTS',
};

const MESSAGE_BY_STATUS: Record<number, string> = {
  400: 'Solicitud inválida',
  401: 'No autenticado',
  403: 'No autorizado',
  404: 'Recurso no encontrado',
  405: 'Método no permitido',
  409: 'Conflicto con el estado actual',
  413: 'Solicitud demasiado grande',
  415: 'Tipo de contenido no soportado',
  422: 'Datos inválidos',
  429: 'Demasiadas solicitudes',
};

export const INTERNAL_ERROR_MESSAGE = 'Error interno del servidor';

export function errorCodeFor(status: number): string {
  return CODE_BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR');
}

// Los mensajes de los 4xx son genéricos por estado: el texto que arma NestJS o Fastify
// (rutas, nombres de campos internos) no sale al cliente. Los casos de uso que necesiten un
// mensaje propio lanzarán su propia excepción tipada.
export function errorMessageFor(status: number): string {
  return MESSAGE_BY_STATUS[status] ?? (status >= 500 ? INTERNAL_ERROR_MESSAGE : 'Error');
}
