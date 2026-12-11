import { useEffect, useState } from 'react';
import { type Attribute, fetchAttributeDefinitions } from '../../api/attributes';
import { PRODUCT } from '../../copy/glossary';
import { Field } from '../../design/Field';
import { Select } from '../../design/Select';
import { type AttributeValues, applicableAttributes } from './attribute-rules';
import styles from './ProductScreen.module.css';

/** Atributos que el admin definió. Si no cargan, el producto se puede guardar igual; la API decide. */
export function useAttributeDefinitions(): Attribute[] {
  const [defs, setDefs] = useState<Attribute[]>([]);
  useEffect(() => {
    let mounted = true;
    fetchAttributeDefinitions().then(
      (list) => mounted && setDefs(list),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, []);
  return defs;
}

const labelOf = (def: Attribute) =>
  [
    def.label,
    def.unitLabel ? ` (${def.unitLabel})` : '',
    def.required ? ' (obligatorio)' : '',
  ].join('');

/** Un campo por atributo que aplica a la categoría: texto, número, sí/no o lista. */
export function AttributeFields(props: {
  defs: readonly Attribute[];
  categoryId: string;
  values: AttributeValues;
  errors?: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
}) {
  const shown = applicableAttributes(props.defs, props.categoryId);
  if (shown.length === 0) return null;
  return (
    <fieldset className={styles.group}>
      <legend>{PRODUCT.attributes}</legend>
      <div className={styles.grid}>
        {shown.map((def) => {
          const value = props.values[def.key] ?? '';
          const error = props.errors?.[def.key];
          if (def.dataType === 'LIST' || def.dataType === 'BOOLEAN') {
            const options =
              def.dataType === 'BOOLEAN'
                ? [
                    { value: 'true', text: PRODUCT.yes },
                    { value: 'false', text: PRODUCT.no },
                  ]
                : (def.options ?? []).map((o) => ({ value: o, text: o }));
            return (
              <Select
                key={def.key}
                label={labelOf(def)}
                value={value}
                error={error}
                onChange={(e) => props.onChange(def.key, e.target.value)}
              >
                <option value="">{PRODUCT.noAttributeValue}</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.text}
                  </option>
                ))}
              </Select>
            );
          }
          return (
            <Field
              key={def.key}
              label={labelOf(def)}
              value={value}
              error={error}
              maxLength={500}
              inputMode={def.dataType === 'NUMBER' ? 'decimal' : undefined}
              onChange={(e) => props.onChange(def.key, e.target.value)}
            />
          );
        })}
      </div>
    </fieldset>
  );
}
