import { ApiError } from '../../api/errors';

/** El mensaje de la API con sus observaciones, sin textos internos de otros errores. */
export function describeError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.issues.length === 0) return error.message;
  return `${error.message}: ${error.issues.map((i) => i.message).join('; ')}`;
}
