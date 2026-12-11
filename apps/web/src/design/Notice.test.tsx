// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Notice } from './Notice';

afterEach(cleanup);

describe('Notice', () => {
  it('anuncia el mensaje en la región que ya existía', () => {
    const { rerender } = render(<Notice />);
    const region = screen.getByRole('alert');
    expect(region.textContent).toBe('');

    rerender(<Notice tone="danger">Usuario o contraseña incorrectos</Notice>);

    expect(screen.getByRole('alert')).toBe(region);
    expect(region.textContent).toBe('Usuario o contraseña incorrectos');
    expect(region.getAttribute('data-tone')).toBe('danger');
  });

  it('por defecto es una advertencia', () => {
    render(<Notice>Espera un momento</Notice>);

    expect(screen.getByRole('alert').getAttribute('data-tone')).toBe('warning');
  });

  it('el tono no depende solo del color: lleva un icono decorativo, y vacío no lleva nada', () => {
    const { rerender } = render(<Notice tone="success" />);
    const region = screen.getByRole('alert');
    expect(region.querySelector('svg')).toBeNull();

    rerender(<Notice tone="success">Venta registrada</Notice>);

    expect(region.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(region.textContent).toBe('Venta registrada');
  });
});
