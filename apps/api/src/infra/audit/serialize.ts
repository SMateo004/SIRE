import { AUDIT_ALLOWLISTS, type AuditEntityType } from './allowlists.js';

export type AuditSnapshot = Record<string, unknown>;

// Deja solo los campos de la lista permitida de la entidad y los convierte a JSON estable:
// fechas en ISO, bigint como texto. Un Buffer es un error: ningún valor binario va a la auditoría.
export function serializeAuditSnapshot(
  entityType: AuditEntityType,
  snapshot: AuditSnapshot | null | undefined,
): AuditSnapshot | null {
  if (snapshot == null) return null;
  const allowed: readonly string[] = AUDIT_ALLOWLISTS[entityType];
  const out: AuditSnapshot = {};
  for (const field of allowed) {
    if (Object.hasOwn(snapshot, field)) {
      out[field] = toJsonValue(snapshot[field], `${entityType}.${field}`);
    }
  }
  return out;
}

function toJsonValue(value: unknown, path: string): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) {
    throw new Error(`Valor binario en la auditoría (${path}): no se serializa`);
  }
  if (Array.isArray(value)) return value.map((v, i) => toJsonValue(v, `${path}[${i}]`));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, toJsonValue(v, `${path}.${k}`)]),
    );
  }
  throw new Error(`Valor no serializable en la auditoría (${path})`);
}
