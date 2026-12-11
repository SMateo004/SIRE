import { describe, expect, it } from 'vitest';
import * as glossary from './glossary';

/** Todos los textos del glosario, también los que arman una frase con un dato. */
function texts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return texts((value as (...a: unknown[]) => unknown)('X', 2));
  if (value && typeof value === 'object') return Object.values(value).flatMap(texts);
  return [];
}

describe('glosario', () => {
  const { RETIRED_WORDS, ...rest } = glossary;
  const all = texts(rest);

  it('tiene textos', () => {
    expect(all.length).toBeGreaterThan(30);
  });

  it.each(RETIRED_WORDS)('ningún texto usa «%s»', (word) => {
    expect(all.filter((t) => new RegExp(`\b${word}`, 'i').test(t))).toEqual([]);
  });

  it('los atajos del menú no se repiten', () => {
    const keys = Object.values(glossary.SHORTCUTS.nav);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
