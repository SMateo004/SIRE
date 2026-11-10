import { z } from 'zod';

export const NETWORK_ERROR = 'NETWORK_ERROR';
export const UNEXPECTED_RESPONSE = 'UNEXPECTED_RESPONSE';

export type ApiIssue = { path: string; message: string };

type ApiErrorFields = {
  status: number;
  code: string;
  message: string;
  requestId?: string | undefined;
  issues?: ApiIssue[] | undefined;
  retryAfterSeconds?: number | undefined;
};

/** Forma única de todo error de la API, también de los que no llegan a ser una respuesta suya. */
export class ApiError extends Error {
  /** 0 si no hubo respuesta del servidor. */
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly issues: ApiIssue[];
  readonly retryAfterSeconds: number | undefined;

  constructor(fields: ApiErrorFields) {
    super(fields.message);
    this.name = 'ApiError';
    this.status = fields.status;
    this.code = fields.code;
    this.requestId = fields.requestId;
    this.issues = fields.issues ?? [];
    this.retryAfterSeconds = fields.retryAfterSeconds;
  }
}

const errorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null || !/^\d+$/.test(header)) return undefined;
  const seconds = Number(header);
  return seconds > 0 ? seconds : undefined;
}

export function networkError(): ApiError {
  return new ApiError({
    status: 0,
    code: NETWORK_ERROR,
    message: 'No se pudo conectar con el servidor',
  });
}

export function unexpectedResponse(status: number): ApiError {
  return new ApiError({
    status,
    code: UNEXPECTED_RESPONSE,
    message: 'El servidor dio una respuesta inesperada',
  });
}

export async function errorFromResponse(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => undefined);
  const parsed = errorBody.safeParse(body);
  // Un proxy caído responde HTML: ese texto nunca se muestra.
  if (!parsed.success) return unexpectedResponse(response.status);
  return new ApiError({
    status: response.status,
    ...parsed.data.error,
    retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
  });
}
