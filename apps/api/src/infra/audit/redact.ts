import { isForbiddenAuditField } from './allowlists.js';

// Segunda barrera al LEER la auditoría. Las listas permitidas (ADR-021) ya dejan fuera secretos y
// costos al escribir, pero la auditoría la ve quien tenga auditoria.ver, que no implica
// producto.ver_costo ni ver márgenes: aunque un evento viejo o una lista futura trajera un campo de
// esos, aquí se quita antes de responder. Se mira el nombre del campo, a cualquier profundidad.
const HIDDEN_FIELD = /cost|margin|loss|average|ganancia|utilidad/i;

export const REDACTED_FIELD = (field: string): boolean =>
  isForbiddenAuditField(field) || HIDDEN_FIELD.test(field);

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !REDACTED_FIELD(key))
        .map(([key, inner]) => [key, redact(inner)]),
    );
  }
  return value;
}
