import { describe, expect, it } from 'vitest';
import { lockOrder } from './internal/stock.service.js';

// H1: el orden en que se toman los cerrojos de costo es el mismo para todos.
describe('orden de los cerrojos de costo', () => {
  it('ids distintos, en minúsculas, de menor a mayor', () => {
    const a = '0193a000-0000-7000-8000-00000000000a';
    const b = '0193a000-0000-7000-8000-00000000000b';
    expect(lockOrder([b, a, b.toUpperCase(), a])).toEqual([a, b]);
    expect(lockOrder([])).toEqual([]);
  });
});
