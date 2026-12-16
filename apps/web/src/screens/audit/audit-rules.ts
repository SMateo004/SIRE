import { AUDIT } from '../../copy/glossary';
import { formatWhen } from '../transfer/transfer-rules';

/** «failedLoginCount» o «cancelled_movements» en palabras: «Failed login count» no sirve, así que solo
 *  se usa para claves que el glosario no conoce (por ejemplo, un atributo que creó el admin). */
function words(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Nombre legible de un campo: el del glosario o, si no lo conoce, la clave escrita en palabras. */
export function fieldLabel(key: string): string {
  return AUDIT.fields[key] ?? words(key);
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Valor legible: sí/no, estados en palabras y fechas con el formato de la pantalla. */
export function valueLabel(v: unknown): string {
  if (typeof v === 'boolean') return AUDIT.values[String(v)] ?? String(v);
  if (typeof v === 'number') return String(v);
  if (typeof v !== 'string') return '—';
  if (ISO.test(v)) return formatWhen(v);
  return AUDIT.values[v] ?? v;
}

/**
 * Aplana el detalle guardado en líneas «Campo: valor» legibles: nada de claves técnicas ni de JSON
 * crudo. Lo anidado se escribe «Atributos › Rosca: M20»; una lista de objetos numera sus elementos
 * («Permisos › 2 › Nombre») y una lista de textos repite el campo en cada línea.
 */
export function detailLines(value: unknown, path: string[] = []): string[] {
  const name = path.join(' › ');
  if (value === null || value === undefined) return path.length > 0 ? [`${name}: —`] : [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      typeof item === 'object' && item !== null
        ? detailLines(item, [...path, String(index + 1)])
        : [`${name}: ${valueLabel(item)}`],
    );
  }
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) =>
      detailLines(inner, [...path, fieldLabel(key)]),
    );
  }
  return [`${name}: ${valueLabel(value)}`];
}

/** El rango de fechas es válido si «desde» no es posterior a «hasta». Devuelve el problema o null. */
export function rangeProblem(from: string, to: string): string | null {
  return from !== '' && to !== '' && from > to ? AUDIT.filters.badRange : null;
}
