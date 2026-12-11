import { describe, expect, it } from 'vitest';
// @ts-expect-error: módulo JavaScript de scripts/, sin tipos.
import { integrationSuitesInUse, parseSelection } from '../scripts/mutation-select.mjs';

// PD-22: el job nocturno corre las mutaciones de integración repartidas por suite. Cada una tiene que
// caer en un solo job, y una suite o un ID mal escritos no pueden pasar en vacío.

type Selection = { list?: string[]; chosen?: { id: string }[] };
const select = parseSelection as (argv: string[], m: unknown, s: unknown) => Selection;

const SUITES = {
  sales: {},
  web: {},
  'int-sales': { integration: true },
  'int-cash': { integration: true },
  'int-import': { integration: true },
};
const MUTATIONS = [
  { id: 'U-1', suites: ['sales'] },
  { id: 'I-1', suites: ['int-sales'] },
  { id: 'I-2', suites: ['sales', 'int-cash', 'int-sales'] },
  { id: 'I-3', suites: ['int-import', 'web'] },
];

describe('selección de mutaciones', () => {
  it('sin argumentos, todas; con IDs, esas', () => {
    expect(select([], MUTATIONS, SUITES).chosen?.map((m) => m.id)).toEqual([
      'U-1',
      'I-1',
      'I-2',
      'I-3',
    ]);
    expect(select(['I-3', 'U-1'], MUTATIONS, SUITES).chosen?.map((m) => m.id)).toEqual([
      'U-1',
      'I-3',
    ]);
  });

  it('--suite toma las que se juzgan primero con esa suite: cada una en un solo job', () => {
    const jobs = (integrationSuitesInUse as (m: unknown, s: unknown) => string[])(
      MUTATIONS,
      SUITES,
    );
    expect(jobs).toEqual(['int-cash', 'int-import', 'int-sales']);
    const perJob = jobs.map((suite) =>
      select([`--suite=${suite}`], MUTATIONS, SUITES).chosen!.map((m) => m.id),
    );
    expect(perJob).toEqual([['I-2'], ['I-3'], ['I-1']]);
    // Todas las de integración, ninguna repetida, ninguna unitaria.
    expect(perJob.flat().sort()).toEqual(['I-1', 'I-2', 'I-3']);
  });

  it('--list-integration-suites devuelve la lista para la matriz del workflow', () => {
    expect(select(['--list-integration-suites'], MUTATIONS, SUITES)).toEqual({
      list: ['int-cash', 'int-import', 'int-sales'],
    });
  });

  it('una suite o un ID que no existen son un error, no una corrida vacía', () => {
    expect(() => select(['--suite=int-nada'], MUTATIONS, SUITES)).toThrow(/int-nada/);
    expect(() => select(['--suite=sales'], MUTATIONS, SUITES)).toThrow(/sales/);
    expect(() => select(['X-99'], MUTATIONS, SUITES)).toThrow(/X-99/);
  });
});
