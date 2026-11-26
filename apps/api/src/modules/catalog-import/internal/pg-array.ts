// Una lista como un solo parámetro de PostgreSQL (literal de arreglo), para `= any($1::text[])`.
// Dentro de sql`` un arreglo se expande en un parámetro por elemento, y PostgreSQL admite a lo sumo
// 65.535 por consulta: con 50.000 filas del importador, los códigos pasan ese tope (medición IMP-17).

/** `['a', 'b"c']` → `{"a","b\"c"}`: cada elemento entre comillas, con `\` y `"` escapados. */
export function pgArrayLiteral(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;
}
