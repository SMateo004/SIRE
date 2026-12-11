import { describe, expect, it } from 'vitest';
import {
  defaultRuleValues,
  parseRuleValue,
  RULE_SETTING_NAMES,
  RULE_SETTINGS,
  ruleNameOfKey,
} from '@sisrep/shared';

describe('reglas configurables', () => {
  it('cada regla tiene su valor por defecto entre los permitidos y un texto por valor', () => {
    for (const name of RULE_SETTING_NAMES) {
      const definition = RULE_SETTINGS[name];
      expect(definition.values).toContain(definition.defaultValue);
      for (const value of definition.values) {
        expect(
          (definition.valueLabels as Record<string, string>)[value],
          `${name}.${value}`,
        ).toBeTruthy();
      }
    }
  });

  it('las claves son únicas y se reconocen', () => {
    const keys = RULE_SETTING_NAMES.map((n) => RULE_SETTINGS[n].key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const name of RULE_SETTING_NAMES)
      expect(ruleNameOfKey(RULE_SETTINGS[name].key)).toBe(name);
    expect(ruleNameOfKey('otra.cosa')).toBeNull();
  });

  it('un valor guardado inválido vuelve al de por defecto, no se adivina', () => {
    expect(parseRuleValue('voidWindow', 'SAME_DAY')).toBe('SAME_DAY');
    expect(parseRuleValue('voidWindow', 'ayer')).toBe('ANY_DATE');
    expect(parseRuleValue('voidWindow', undefined)).toBe('ANY_DATE');
  });

  it('los valores por defecto conservan lo que el sistema ya hacía y H2 queda en el más estricto', () => {
    expect(defaultRuleValues()).toEqual({
      marginScope: 'ANY_BRANCH',
      voidWindow: 'ANY_DATE',
      returnLocation: 'INDICATED',
      returnPermission: 'SALE_AND_RESTOCK_BRANCH',
    });
  });
});
