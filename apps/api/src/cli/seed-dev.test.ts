import { describe, expect, it } from 'vitest';
import { assertDevSeedAllowed, SeedRefusedError } from './seed-dev.js';

// La guardia del seed de desarrollo: NODE_ENV development/test **y** confirmación explícita.
describe('assertDevSeedAllowed', () => {
  it.each([undefined, '', 'production', 'staging', 'Development'])(
    'rechaza NODE_ENV=%s aunque venga la confirmación',
    (nodeEnv) => {
      expect(() => assertDevSeedAllowed({ nodeEnv, allow: true })).toThrow(SeedRefusedError);
    },
  );

  it.each(['development', 'test'])(
    'rechaza NODE_ENV=%s sin la confirmación explícita',
    (nodeEnv) => {
      expect(() => assertDevSeedAllowed({ nodeEnv, allow: false })).toThrow(/--yes-dev-seed/);
    },
  );

  it.each(['development', 'test'])('permite NODE_ENV=%s con la confirmación', (nodeEnv) => {
    expect(() => assertDevSeedAllowed({ nodeEnv, allow: true })).not.toThrow();
  });

  it('el mensaje dice qué NODE_ENV encontró, o "vacío"', () => {
    expect(() => assertDevSeedAllowed({ nodeEnv: undefined, allow: true })).toThrow(/vacío/);
    expect(() => assertDevSeedAllowed({ nodeEnv: '', allow: true })).toThrow(/vacío/);
    expect(() => assertDevSeedAllowed({ nodeEnv: 'staging', allow: true })).toThrow(/staging/);
  });
});
