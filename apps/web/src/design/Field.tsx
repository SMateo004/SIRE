import { type ComponentProps, useId } from 'react';
import styles from './Field.module.css';

type FieldProps = Omit<ComponentProps<'input'>, 'id'> & {
  label: string;
  error?: string | undefined;
};

export function Field({
  label,
  error,
  className,
  'aria-describedby': describedBy,
  ...rest
}: FieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const description = [describedBy, error ? errorId : undefined].filter(Boolean).join(' ');

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        {...rest}
        id={id}
        className={[styles.input, className].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={description || undefined}
      />
      {/* La región existe siempre: un lector de pantalla anuncia los cambios de una región ya presente. */}
      <p id={errorId} role="alert" className={styles.error}>
        {error}
      </p>
    </div>
  );
}
