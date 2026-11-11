// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Form } from './Form';

afterEach(cleanup);

function renderForm(
  props: { submitting?: boolean; submitDisabled?: boolean; onSubmit?: () => void } = {},
) {
  const onSubmit = props.onSubmit ?? vi.fn();
  const { container } = render(
    <Form
      submitLabel="Entrar"
      onSubmit={onSubmit}
      submitting={props.submitting ?? false}
      submitDisabled={props.submitDisabled ?? false}
    >
      <input aria-label="Usuario" />
    </Form>,
  );
  return {
    onSubmit,
    form: container.querySelector('form') as HTMLFormElement,
    button: screen.getByRole<HTMLButtonElement>('button', { name: 'Entrar' }),
  };
}

describe('Form', () => {
  it('tiene un botón submit habilitado, la condición para que Enter envíe', () => {
    const { button, form } = renderForm();

    expect(button.type).toBe('submit');
    expect(button.form).toBe(form);
    expect(button.disabled).toBe(false);
  });

  it('envía una vez y evita que el navegador navegue', () => {
    const { form, onSubmit } = renderForm();

    const notPrevented = fireEvent.submit(form);

    expect(notPrevented).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('mientras envía deshabilita el botón y no vuelve a enviar', () => {
    const { button, onSubmit } = renderForm({ submitting: true });

    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('deja la validación a la aplicación y sus mensajes en español', () => {
    const { form } = renderForm();

    expect(form.noValidate).toBe(true);
  });
});

describe('Form con el envío deshabilitado', () => {
  it('no envía y no se anuncia como ocupado', () => {
    const { button, onSubmit } = renderForm({ submitDisabled: true });

    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(button.hasAttribute('aria-busy')).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
