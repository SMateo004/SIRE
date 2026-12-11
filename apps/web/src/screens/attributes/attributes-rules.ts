import { ATTRIBUTES } from '../../copy/glossary';
import type { AttributeType } from '../../api/attributes';

export const KEY = /^[a-z][a-z0-9_]{0,62}$/;

/** «Uno por línea» → lista sin vacíos ni espacios sobrantes. */
export const parseOptions = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function hasDuplicates(list: readonly string[]): boolean {
  return new Set(list.map((v) => v.toLowerCase())).size !== list.length;
}

/** Lo que falta para guardar un atributo, en palabras de mostrador. */
export function attributeMissing(input: {
  creating: boolean;
  key: string;
  label: string;
  dataType: AttributeType;
  optionsText: string;
  reason: string;
}): string[] {
  const missing: string[] = [];
  if (input.creating && !KEY.test(input.key)) missing.push(ATTRIBUTES.missingKey);
  if (input.label.trim() === '') missing.push(ATTRIBUTES.missingLabel);
  if (input.dataType === 'LIST') {
    const options = parseOptions(input.optionsText);
    if (options.length === 0 || hasDuplicates(options)) missing.push(ATTRIBUTES.missingOptions);
  }
  if (!input.creating && input.reason.trim().length < 3) missing.push(ATTRIBUTES.missingReason);
  return missing;
}
