import { describe, expect, it } from 'vitest';
import { type AttributeDefinitionRule, validateAttributes } from './internal/attributes.js';

const CAT_FILTERS = 'cat-filtros';
const CAT_BRAKES = 'cat-frenos';

const rules: AttributeDefinitionRule[] = [
  {
    key: 'material',
    label: 'Material',
    dataType: 'TEXT',
    options: null,
    required: false,
    categoryIds: [],
  },
  {
    key: 'diametro_mm',
    label: 'Diámetro',
    dataType: 'NUMBER',
    options: null,
    required: true,
    categoryIds: [CAT_FILTERS],
  },
  {
    key: 'con_sensor',
    label: 'Con sensor',
    dataType: 'BOOLEAN',
    options: null,
    required: false,
    categoryIds: [CAT_BRAKES],
  },
  {
    key: 'rosca',
    label: 'Rosca',
    dataType: 'LIST',
    options: ['M20', 'M22'],
    required: false,
    categoryIds: [],
  },
];

describe('atributos del producto contra el catálogo (ADR-027 §6)', () => {
  it('acepta valores del tipo correcto y recorta el texto', () => {
    expect(
      validateAttributes(
        { material: '  papel ', diametro_mm: 76, rosca: 'M20' },
        rules,
        CAT_FILTERS,
      ),
    ).toEqual({ ok: true, value: { material: 'papel', diametro_mm: 76, rosca: 'M20' } });
  });

  it.each([
    ['material', 5, 'Tiene que ser un texto no vacío'],
    ['material', '   ', 'Tiene que ser un texto no vacío'],
    ['material', 'x'.repeat(501), 'Hasta 500 caracteres'],
    ['diametro_mm', '76', 'Tiene que ser un número'],
    ['diametro_mm', Number.NaN, 'Tiene que ser un número'],
    ['rosca', 'M24', 'Tiene que ser uno de los valores de la lista'],
    ['rosca', true, 'Tiene que ser uno de los valores de la lista'],
  ])('%s = %j se rechaza', (key, value, message) => {
    const result = validateAttributes({ diametro_mm: 76, [key]: value }, rules, CAT_FILTERS);
    expect(result).toEqual({ ok: false, issues: [{ path: `attributes.${key}`, message }] });
  });

  it('booleano: true y false pasan; "true" no', () => {
    expect(validateAttributes({ con_sensor: false }, rules, CAT_BRAKES).ok).toBe(true);
    expect(validateAttributes({ con_sensor: 'true' }, rules, CAT_BRAKES)).toEqual({
      ok: false,
      issues: [{ path: 'attributes.con_sensor', message: 'Tiene que ser verdadero o falso' }],
    });
  });

  it('una clave fuera del catálogo se rechaza', () => {
    expect(validateAttributes({ color: 'rojo' }, rules, null)).toEqual({
      ok: false,
      issues: [{ path: 'attributes.color', message: 'El atributo no existe en el catálogo' }],
    });
  });

  it('el obligatorio de su categoría se exige; el de otra categoría, no', () => {
    expect(validateAttributes({}, rules, CAT_FILTERS)).toEqual({
      ok: false,
      issues: [{ path: 'attributes.diametro_mm', message: 'Diámetro es obligatorio' }],
    });
    expect(validateAttributes({}, rules, CAT_BRAKES)).toEqual({ ok: true, value: {} });
    expect(validateAttributes({}, rules, null)).toEqual({ ok: true, value: {} });
  });

  it('un atributo de otra categoría, o de una categoría con producto sin categoría, se rechaza', () => {
    const message = 'El atributo no aplica a la categoría del producto';
    expect(validateAttributes({ con_sensor: true, diametro_mm: 1 }, rules, CAT_FILTERS)).toEqual({
      ok: false,
      issues: [{ path: 'attributes.con_sensor', message }],
    });
    expect(validateAttributes({ con_sensor: true }, rules, null)).toEqual({
      ok: false,
      issues: [{ path: 'attributes.con_sensor', message }],
    });
  });

  it('un atributo sin categorías aplica a todos', () => {
    expect(validateAttributes({ material: 'metal' }, rules, CAT_BRAKES).ok).toBe(true);
    expect(validateAttributes({ material: 'metal' }, rules, null).ok).toBe(true);
  });
});
