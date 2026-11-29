// Tasas como texto, sin float (CLAUDE.md §8): '0.25' y '0.2500' son la misma. Solo para tasas ya
// validadas (0 ≤ m < 1, hasta 4 decimales).
export function sameRate(a: string, b: string): boolean {
  const fixed = (value: string) => {
    const [int = '0', dec = ''] = value.split('.');
    return `${Number.parseInt(int, 10)}.${dec.padEnd(4, '0')}`;
  };
  return fixed(a) === fixed(b);
}
