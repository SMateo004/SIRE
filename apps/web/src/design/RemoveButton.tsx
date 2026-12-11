import type { ComponentProps } from 'react';
import styles from './RemoveButton.module.css';

type RemoveButtonProps = Omit<ComponentProps<'button'>, 'type' | 'children'> & {
  /** Nombre accesible con lo que se quita: «Quitar Bujía iridio». */
  'aria-label': string;
};

/** «Quitar» de una línea o un ítem: el mismo tamaño y color en todas las pantallas. */
export function RemoveButton({ className, ...rest }: RemoveButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      className={[styles.remove, className].filter(Boolean).join(' ')}
    >
      Quitar
    </button>
  );
}
