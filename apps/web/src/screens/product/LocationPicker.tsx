import { LOCATION_MAX_LENGTH } from '@sisrep/shared';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { fetchZones } from '../../api/counter';
import { PRODUCT } from '../../copy/glossary';
import { Field } from '../../design/Field';
import { Select } from '../../design/Select';

/** Opción del selector que abre el campo de la ubicación nueva. */
export const NEW_LOCATION = '__nueva__';

export type Zone = { code: string; products: number };

/** Lo elegido: una ubicación de la lista, o «Ubicación nueva…» con su código. */
export type LocationChoice = { zone: string; newCode: string };
export const NO_LOCATION: LocationChoice = { zone: '', newCode: '' };

/** El código que se envía a la API: '' si no se eligió nada. */
export function chosenLocation(choice: LocationChoice): string {
  return choice.zone === NEW_LOCATION ? choice.newCode.trim() : choice.zone;
}

/** Ubicaciones de cada sucursal, pedidas una vez por sucursal. */
export function useZones(branchIds: readonly string[]): Record<string, Zone[]> {
  const [zones, setZones] = useState<Record<string, Zone[]>>({});
  const key = branchIds.join(',');
  useEffect(() => {
    let mounted = true;
    for (const id of key.split(',').filter(Boolean)) {
      fetchZones(id).then(
        (found) => mounted && setZones((before) => ({ ...before, [id]: found.items })),
        // Sin la lista, igual se puede crear una ubicación nueva.
        () => mounted && setZones((before) => ({ ...before, [id]: [] })),
      );
    }
    return () => {
      mounted = false;
    };
  }, [key]);
  return zones;
}

type LocationPickerProps = {
  label: string;
  zones: readonly Zone[];
  choice: LocationChoice;
  onChange: (choice: LocationChoice) => void;
  /** Texto de la primera opción (sin elegir): «Elige una ubicación» o «La que ya tiene». */
  emptyLabel?: string | undefined;
  /** Etiqueta del campo de la ubicación nueva; distinta si hay varios selectores en la página. */
  newCodeLabel?: string | undefined;
  /** Ubicación que no se ofrece (la actual, al reubicar). */
  exclude?: string | undefined;
  error?: string | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLInputElement>) => void) | undefined;
  /**
   * Dentro de una tabla: controles sin etiqueta visible (la da el encabezado de la columna), con
   * aria-label y la clase de la tabla.
   */
  compact?: { className: string | undefined } | undefined;
};

/**
 * La ubicación se elige de la lista de la sucursal; una nueva solo con «Ubicación nueva…» (el
 * [SUPUESTO] del alta guiada, ahora en todas las pantallas: auditoría de flujos admin).
 */
export function LocationPicker(props: LocationPickerProps) {
  const { choice } = props;
  const options = (
    <>
      <option value="">{props.emptyLabel ?? PRODUCT.chooseLocation}</option>
      {props.zones
        .filter((z) => z.code !== props.exclude)
        .map((z) => (
          <option key={z.code} value={z.code}>
            {PRODUCT.locationOption(z.code, z.products)}
          </option>
        ))}
      <option value={NEW_LOCATION}>{PRODUCT.newLocation}</option>
    </>
  );
  if (props.compact) {
    return (
      <>
        <select
          className={props.compact.className}
          aria-label={props.label}
          value={choice.zone}
          onChange={(e) => props.onChange({ ...choice, zone: e.target.value })}
        >
          {options}
        </select>
        {choice.zone === NEW_LOCATION && (
          <input
            className={props.compact.className}
            aria-label={props.newCodeLabel ?? PRODUCT.newLocationCode}
            maxLength={LOCATION_MAX_LENGTH}
            value={choice.newCode}
            onKeyDown={props.onKeyDown}
            onChange={(e) => props.onChange({ ...choice, newCode: e.target.value })}
          />
        )}
      </>
    );
  }
  return (
    <>
      <Select
        label={props.label}
        value={choice.zone}
        error={props.error}
        onChange={(e) => props.onChange({ ...choice, zone: e.target.value })}
      >
        {options}
      </Select>
      {choice.zone === NEW_LOCATION && (
        <Field
          label={props.newCodeLabel ?? PRODUCT.newLocationCode}
          value={choice.newCode}
          maxLength={LOCATION_MAX_LENGTH}
          onKeyDown={props.onKeyDown}
          onChange={(e) => props.onChange({ ...choice, newCode: e.target.value })}
        />
      )}
    </>
  );
}
