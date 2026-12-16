import { describe, expect, it } from 'vitest';
import type { Attribute } from '../../api/attributes';
import { applicableAttributes, attributeChanges, buildAttributes } from './attribute-rules';

const def = (over: Partial<Attribute>): Attribute => ({
  id: crypto.randomUUID(),
  key: 'material',
  label: 'Material',
  dataType: 'LIST',
  unitLabel: null,
  options: ['Acero'],
  required: false,
  filterable: true,
  categoryIds: [],
  productCount: 0,
  ...over,
});
const CAT = '018f0000-0000-7000-8000-0000000000c1';
const OTHER = '018f0000-0000-7000-8000-0000000000c2';

describe('campos de producto que define el admin', () => {
  it('un atributo sin categorías aplica a todas; con categorías, solo a esas', () => {
    const all = def({ key: 'a' });
    const only = def({ key: 'b', categoryIds: [CAT] });
    expect(applicableAttributes([all, only], '').map((d) => d.key)).toEqual(['a']);
    expect(applicableAttributes([all, only], CAT).map((d) => d.key)).toEqual(['a', 'b']);
    expect(applicableAttributes([all, only], OTHER).map((d) => d.key)).toEqual(['a']);
  });

  it('convierte al tipo del atributo y dice qué obligatorio falta', () => {
    const defs = [
      def({ key: 'largo', label: 'Largo', dataType: 'NUMBER', options: null }),
      def({ key: 'original', label: 'Original', dataType: 'BOOLEAN', options: null }),
      def({ key: 'nota', label: 'Nota', dataType: 'TEXT', options: null }),
      def({ key: 'lado', label: 'Lado', dataType: 'LIST', options: ['Izq'], required: true }),
    ];
    const ok = buildAttributes(defs, '', {
      largo: ' 12,5 ',
      original: 'false',
      nota: '  hola ',
      lado: 'Izq',
    });
    expect(ok).toEqual({
      attributes: { largo: 12.5, original: false, nota: 'hola', lado: 'Izq' },
      missing: [],
      errors: {},
    });
    const bad = buildAttributes(defs, '', { largo: 'doce', original: '', nota: '', lado: '' });
    expect(bad.attributes).toEqual({});
    expect(bad.missing).toEqual(['Lado']);
    expect(bad.errors).toEqual({ largo: 'Tiene que ser un número.' });
  });

  it('un obligatorio de otra categoría no se exige', () => {
    const only = def({ key: 'b', label: 'B', required: true, categoryIds: [CAT] });
    expect(buildAttributes([only], OTHER, {}).missing).toEqual([]);
    expect(buildAttributes([only], CAT, {}).missing).toEqual(['B']);
  });

  it('edición: viaja lo que cambió y un campo vaciado manda null', () => {
    const defs = [
      def({ key: 'material', options: ['Acero', 'Aluminio'] }),
      def({ key: 'nota', dataType: 'TEXT', options: null }),
      def({ key: 'largo', dataType: 'NUMBER', options: null }),
    ];
    const original = { material: 'Acero', nota: 'vieja', largo: 3 };
    expect(
      attributeChanges(defs, '', original, { material: 'Acero', nota: 'vieja', largo: '3' }),
    ).toEqual({});
    expect(
      attributeChanges(defs, '', original, { material: 'Aluminio', nota: '', largo: '3,5' }),
    ).toEqual({ material: 'Aluminio', nota: null, largo: 3.5 });
    // Un número mal escrito no borra el valor guardado.
    expect(
      attributeChanges(defs, '', original, { material: 'Acero', nota: 'vieja', largo: 'x' }),
    ).toEqual({});
  });
});
