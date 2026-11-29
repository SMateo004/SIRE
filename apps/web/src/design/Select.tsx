import { type ComponentProps, useId } from 'react';
import fieldStyles from './Field.module.css';

type SelectProps = Omit<ComponentProps<'select'>, 'id'> & {
  label: string;
  error?: string | undefined;
};

/** Lista desplegable con etiqueta y región de error, como Field. */
export function Select({ label, error, className, children, ...rest }: SelectProps) {
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className={fieldStyles.field}>
      <label htmlFor={id} className={fieldStyles.label}>
        {label}
      </label>
      <select
        {...rest}
        id={id}
        className={[fieldStyles.input, className].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      >
        {children}
      </select>
      <p id={errorId} role="alert" className={fieldStyles.error}>
        {error}
      </p>
    </div>
  );
}
