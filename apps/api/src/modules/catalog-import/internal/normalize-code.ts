// Copia en TypeScript de normalize_code (migración 0013, ADR-027 §2):
//   upper(regexp_replace($1, '[[:space:]./\-]', '', 'g'))
// Mayúsculas, sin espacios, puntos, barras ni guiones. El importador la usa para detectar códigos
// internos repetidos antes de tocar la base.
//
// Riesgo hasta el PR 4: no hay un test que la compare con la función de PostgreSQL. [[:space:]]
// depende de la configuración regional de la base y upper() de su intercalación; aquí se quitan solo
// los espacios ASCII y se usa toUpperCase(). Pueden diferir en espacios Unicode raros (que cleanText
// ya convierte en espacio común) y en letras como «ß», que JavaScript pasa a «SS».

const CODE_SEPARATORS = /[ \t\n\v\f\r./-]/g;

export function normalizeCode(code: string): string {
  return code.replace(CODE_SEPARATORS, '').toUpperCase();
}
