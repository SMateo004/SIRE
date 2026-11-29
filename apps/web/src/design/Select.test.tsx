// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select } from './Select';

afterEach(cleanup);

describe('Select', () => {
  it('se nombra por su etiqueta y avisa el cambio', () => {
    const onChange = vi.fn<(value: string) => void>();
    render(
      <Select label="Forma de pago" value="CASH" onChange={(e) => onChange(e.target.value)}>
        <option value="CASH">Efectivo</option>
        <option value="QR">QR</option>
      </Select>,
    );
    fireEvent.change(screen.getByLabelText('Forma de pago'), { target: { value: 'QR' } });
    expect(onChange).toHaveBeenCalledWith('QR');
  });

  it('con error queda inválido y describe el error', () => {
    render(
      <Select label="Reparto" error="Elige cómo repartir" defaultValue="">
        <option value="">—</option>
      </Select>,
    );
    const select = screen.getByLabelText('Reparto');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    const describedBy = select.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)!.textContent).toBe('Elige cómo repartir');
  });
});
