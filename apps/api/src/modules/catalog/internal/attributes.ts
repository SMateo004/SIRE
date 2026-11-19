// Validación de product.attributes contra el catálogo attribute_definition (ADR-027 §6). Pura: el
// servicio carga las definiciones y la categoría final del producto, y esta función decide.
//
// [SUPUESTO P-3] Un atributo sin categorías asignadas aplica a todos los productos. Uno con
// categorías aplica solo a productos de esas categorías: un valor de otra categoría se rechaza y un
// obligatorio de otra categoría no se exige.

export type AttributeDataType = 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'LIST';

export interface AttributeDefinitionRule {
  key: string;
  label: string;
  dataType: AttributeDataType;
  options: readonly string[] | null;
  required: boolean;
  /** Vacío: aplica a todas las categorías. */
  categoryIds: readonly string[];
}

export interface AttributeIssue {
  path: string;
  message: string;
}

export type AttributeValue = string | number | boolean;

const MAX_TEXT = 500;

function applies(rule: AttributeDefinitionRule, categoryId: string | null): boolean {
  return (
    rule.categoryIds.length === 0 || (categoryId !== null && rule.categoryIds.includes(categoryId))
  );
}

function checkValue(rule: AttributeDefinitionRule, value: unknown): string | null {
  switch (rule.dataType) {
    case 'TEXT':
      if (typeof value !== 'string' || value.trim() === '')
        return 'Tiene que ser un texto no vacío';
      if (value.length > MAX_TEXT) return `Hasta ${MAX_TEXT} caracteres`;
      return null;
    case 'NUMBER':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'Tiene que ser un número';
    case 'BOOLEAN':
      return typeof value === 'boolean' ? null : 'Tiene que ser verdadero o falso';
    case 'LIST':
      return typeof value === 'string' && (rule.options ?? []).includes(value)
        ? null
        : 'Tiene que ser uno de los valores de la lista';
  }
}

/**
 * Valida el conjunto final de atributos del producto. Devuelve los atributos normalizados (texto
 * sin espacios en los extremos) o la lista de problemas, con path `attributes.<clave>`.
 */
export function validateAttributes(
  attributes: Readonly<Record<string, unknown>>,
  rules: readonly AttributeDefinitionRule[],
  categoryId: string | null,
): { ok: true; value: Record<string, AttributeValue> } | { ok: false; issues: AttributeIssue[] } {
  const byKey = new Map(rules.map((rule) => [rule.key, rule] as const));
  const issues: AttributeIssue[] = [];
  const value: Record<string, AttributeValue> = {};

  for (const [key, raw] of Object.entries(attributes)) {
    const path = `attributes.${key}`;
    const rule = byKey.get(key);
    if (!rule) {
      issues.push({ path, message: 'El atributo no existe en el catálogo' });
      continue;
    }
    if (!applies(rule, categoryId)) {
      issues.push({ path, message: 'El atributo no aplica a la categoría del producto' });
      continue;
    }
    const problem = checkValue(rule, raw);
    if (problem) {
      issues.push({ path, message: problem });
      continue;
    }
    value[key] = typeof raw === 'string' ? raw.trim() : (raw as AttributeValue);
  }

  for (const rule of rules) {
    if (rule.required && applies(rule, categoryId) && !(rule.key in attributes)) {
      issues.push({ path: `attributes.${rule.key}`, message: `${rule.label} es obligatorio` });
    }
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, value };
}
