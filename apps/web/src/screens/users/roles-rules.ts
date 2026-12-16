/** Qué permisos se agregan y cuáles se quitan al guardar un rol. */
export function diffPermissions(
  before: readonly string[],
  after: readonly string[],
): { added: string[]; removed: string[] } {
  const was = new Set(before);
  const now = new Set(after);
  return {
    added: after.filter((k) => !was.has(k)).sort(),
    removed: before.filter((k) => !now.has(k)).sort(),
  };
}
