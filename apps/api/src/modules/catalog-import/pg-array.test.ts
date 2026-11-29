import { describe, expect, it } from 'vitest';
import { pgArrayLiteral } from './internal/pg-array.js';

describe('lista como un solo parámetro de PostgreSQL', () => {
  it('cada elemento va entre comillas, con barras y comillas escapadas', () => {
    expect(pgArrayLiteral([])).toBe('{}');
    expect(pgArrayLiteral(['A-1', 'B,2', 'c"d', 'e\\f', 'NULL', ' '])).toBe(
      '{"A-1","B,2","c\\"d","e\\\\f","NULL"," "}',
    );
  });
});
