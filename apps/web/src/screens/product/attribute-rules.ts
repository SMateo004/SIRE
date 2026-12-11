import type { Attribute } from '../../api/attributes';

// Campos del producto que define el admin (OLEADA 3). Los valores viven como texto en el formulario
// y se convierten al tipo del atributo al enviar; la API vuelve a validar todo (ADR-034).

export type AttributeValues = Record<string, string>;
export type AttributeValue = string | number | boolean;

/** Aplica a la categoría elegida: sin categorías asignadas, a todas (ADR-027, P-3). */
export const applicableAttributes = (defs: readonly Attribute[], categoryId: string) =>
  defs.filter(
    (d) => d.categoryIds.length === 0 || (categoryId !== '' && d.categoryIds.includes(categoryId)),
  );

/** Valores del producto como texto de formulario. */
export function toFormValues(
  attributes: Readonly<Record<string, AttributeValue>>,
): AttributeValues {
  return Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, String(v)]));
}

type Converted = { ok: true; value: AttributeValue } | { ok: false; message: string };

function convert(def: Attribute, text: string): Converted {
  const t = text.trim();
  switch (def.dataType) {
    case 'NUMBER': {
      const n = Number(t.replace(',', '.'));
      return /^-?\d+([.,]\d+)?$/.test(t) && Number.isFinite(n)
        ? { ok: true, value: n }
        : { ok: false, message: 'Tiene que ser un número.' };
    }
    case 'BOOLEAN':
      return { ok: true, value: t === 'true' };
    default:
      return { ok: true, value: t };
  }
}

export interface AttributeResult {
  /** Solo los que tienen valor y aplican a la categoría. */
  attributes: Record<string, AttributeValue>;
  /** Obligatorios sin valor, por nombre. */
  missing: string[];
  /** Por clave del atributo. */
  errors: Record<string, string>;
}

export function buildAttributes(
  defs: readonly Attribute[],
  categoryId: string,
  values: AttributeValues,
): AttributeResult {
  const result: AttributeResult = { attributes: {}, missing: [], errors: {} };
  for (const def of applicableAttributes(defs, categoryId)) {
    const text = (values[def.key] ?? '').trim();
    if (text === '') {
      if (def.required) result.missing.push(def.label);
      continue;
    }
    const converted = convert(def, text);
    if (converted.ok) result.attributes[def.key] = converted.value;
    else result.errors[def.key] = converted.message;
  }
  return result;
}

/**
 * Edición: solo viaja lo que cambió; un campo vaciado manda null (quita el atributo). Un atributo
 * que ya no aplica a la categoría nueva no se toca desde aquí: lo decide la API.
 */
export function attributeChanges(
  defs: readonly Attribute[],
  categoryId: string,
  original: Readonly<Record<string, AttributeValue>>,
  values: AttributeValues,
): Record<string, AttributeValue | null> {
  const built = buildAttributes(defs, categoryId, values);
  const changes: Record<string, AttributeValue | null> = {};
  for (const def of applicableAttributes(defs, categoryId)) {
    const next = built.attributes[def.key];
    const before = original[def.key];
    if (next === undefined) {
      if (before !== undefined && !(def.key in built.errors)) changes[def.key] = null;
    } else if (next !== before) changes[def.key] = next;
  }
  return changes;
}
