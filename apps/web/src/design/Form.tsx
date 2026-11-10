import type { ComponentProps, FormEvent } from 'react';
import { Button } from './Button';
import styles from './Form.module.css';

type FormProps = Omit<ComponentProps<'form'>, 'onSubmit' | 'noValidate'> & {
  onSubmit: () => void;
  submitLabel: string;
  submitting?: boolean;
};

export function Form({
  onSubmit,
  submitLabel,
  submitting = false,
  className,
  children,
  ...rest
}: FormProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    // Sin esto el navegador navegaría y dejaría los campos del formulario en la URL.
    event.preventDefault();
    onSubmit();
  }

  return (
    <form
      {...rest}
      noValidate
      className={[styles.form, className].filter(Boolean).join(' ')}
      onSubmit={handleSubmit}
    >
      {children}
      {/* Enter envía porque hay un botón submit; mientras está deshabilitado, el navegador no envía. */}
      <Button type="submit" loading={submitting}>
        {submitLabel}
      </Button>
    </form>
  );
}
