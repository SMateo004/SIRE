import { z } from 'zod';
import type { SelfSchemas } from '../infra/http/index.js';

// B6-07: qué incumple una ruta @Self. Lee el JSON Schema de entrada: ahí zod deja explícito si un
// objeto es estricto (additionalProperties: false) y si un campo es UUID.

type JsonNode = Record<string, unknown>;

// Por palabras, para no marcar `valid`. Cubre además plurales y formas pegadas como `userid`.
const FORBIDDEN_WORD = /^(?:ids?|(?:user|session|account|target|owner)(?:ids?|s)?)$/;

function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

const COMBINATORS = ['anyOf', 'oneOf', 'allOf'] as const;

function alternatives(node: JsonNode): JsonNode[] | null {
  for (const key of COMBINATORS) {
    if (Array.isArray(node[key])) return node[key] as JsonNode[];
  }
  return null;
}

function isObjectRoot(node: JsonNode): boolean {
  const options = alternatives(node);
  return options ? options.every(isObjectRoot) : node['type'] === 'object';
}

function walk(node: JsonNode, where: string, problems: string[]): void {
  const options = alternatives(node);
  if (options) {
    options.forEach((option) => walk(option, where, problems));
    return;
  }
  if (node['$ref'] !== undefined) {
    problems.push(`${where}: referencia recursiva, no se puede revisar`);
    return;
  }
  if (node['format'] === 'uuid') problems.push(`${where}: campo UUID`);

  if (node['type'] === 'object' || node['properties'] !== undefined) {
    if (node['additionalProperties'] !== false) problems.push(`${where}: objeto no estricto`);
    const properties = (node['properties'] ?? {}) as Record<string, JsonNode>;
    for (const [name, child] of Object.entries(properties)) {
      const path = `${where}.${name}`;
      if (wordsOf(name).some((word) => FORBIDDEN_WORD.test(word))) {
        problems.push(`${path}: nombre de identidad`);
      }
      walk(child, path, problems);
    }
  } else if (node['type'] === 'array') {
    const items = node['items'] as JsonNode | undefined;
    if (items) walk(items, `${where}[]`, problems);
    else problems.push(`${where}[]: acepta cualquier valor`);
  } else if (
    node['type'] === undefined &&
    node['enum'] === undefined &&
    node['const'] === undefined
  ) {
    problems.push(`${where}: acepta cualquier valor`);
  }
}

function schemaProblems(schema: z.ZodType | undefined, where: string): string[] {
  if (!schema) return [`${where}: falta el esquema`];
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonNode;
  const problems: string[] = [];
  if (!isObjectRoot(json)) problems.push(`${where}: la raíz debe ser un objeto`);
  walk(json, where, problems);
  return problems;
}

export function selfRouteProblems(path: string, schemas: SelfSchemas): string[] {
  return [
    ...(path.split('/').some((segment) => segment.startsWith(':'))
      ? [`la ruta tiene un parámetro: ${path}`]
      : []),
    ...schemaProblems(schemas.body, 'body'),
    ...schemaProblems(schemas.query, 'query'),
  ];
}
