// Barridos de campos de costo y margen (ADR-006 §4). Coincide por subcadena, sin distinguir
// mayúsculas: atrapa `cost`, `unitCost`, `costo_real`, `margin`, `margenMinimo`.
export const SENSITIVE_NAME = /cost|margin|costo|margen/i;

type JsonNode = Record<string, unknown>;

function propertyNames(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((item) => propertyNames(item, found));
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const schema = node as JsonNode;
  for (const [name, child] of Object.entries((schema['properties'] ?? {}) as JsonNode)) {
    found.add(name);
    propertyNames(child, found);
  }
  for (const key of ['items', 'anyOf', 'oneOf', 'allOf', 'additionalProperties']) {
    propertyNames(schema[key], found);
  }
}

// Barrido estático: una propiedad de respuesta con nombre sensible en una ruta que no la declara.
export function undeclaredSensitiveFields(document: JsonNode): string[] {
  const problems: string[] = [];
  const paths = document['paths'] as Record<string, Record<string, JsonNode>>;
  for (const [path, operations] of Object.entries(paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      const declared = new Set((operation['x-sensitive-fields'] ?? []) as string[]);
      const names = new Set<string>();
      const responses = operation['responses'] as Record<string, JsonNode>;
      for (const response of Object.values(responses)) {
        const content = response['content'] as Record<string, JsonNode> | undefined;
        propertyNames(content?.['application/json']?.['schema'], names);
      }
      for (const name of names) {
        if (SENSITIVE_NAME.test(name) && !declared.has(name)) {
          problems.push(`${method.toUpperCase()} ${path}: ${name}`);
        }
      }
    }
  }
  return problems;
}

// Barrido dinámico: claves sensibles en un JSON de respuesta, a cualquier profundidad.
export function sensitiveKeysIn(value: unknown, path = '$'): string[] {
  if (Array.isArray(value))
    return value.flatMap((item, i) => sensitiveKeysIn(item, `${path}[${i}]`));
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => [
    ...(SENSITIVE_NAME.test(key) ? [`${path}.${key}`] : []),
    ...sensitiveKeysIn(child, `${path}.${key}`),
  ]);
}
