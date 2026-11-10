// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Field } from './Field';

afterEach(cleanup);

describe('Field', () => {
  it('asocia la etiqueta con el campo', () => {
    render(<Field label="Usuario" />);

    expect(screen.getByLabelText('Usuario').tagName).toBe('INPUT');
  });

  it('sin error no marca el campo inválido y la región queda vacía', () => {
    render(<Field label="Usuario" />);
    const input = screen.getByLabelText('Usuario');

    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('anuncia el error en la región que ya existía y lo enlaza con el campo', () => {
    const { rerender } = render(<Field label="Usuario" />);
    const region = screen.getByRole('alert');

    rerender(<Field label="Usuario" error="Dato obligatorio" />);

    const input = screen.getByLabelText('Usuario');
    expect(screen.getByRole('alert')).toBe(region);
    expect(region.textContent).toBe('Dato obligatorio');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(region.id);
  });

  it('conserva la descripción que ya traía el campo', () => {
    render(<Field label="Usuario" error="Dato obligatorio" aria-describedby="ayuda" />);

    expect(screen.getByLabelText('Usuario').getAttribute('aria-describedby')).toBe(
      `ayuda ${screen.getByRole('alert').id}`,
    );
  });
});
