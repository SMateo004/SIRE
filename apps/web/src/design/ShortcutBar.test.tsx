// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState } from './EmptyState';
import { ShortcutBar } from './ShortcutBar';
import { useShortcuts } from './useShortcuts';

afterEach(cleanup);

describe('ShortcutBar', () => {
  it('muestra cada tecla con su acción, en una nota con nombre', () => {
    render(
      <ShortcutBar
        label="Atajos del teclado"
        hints={[
          { keys: 'Enter', action: 'agrega el repuesto' },
          { keys: 'F9', action: 'cobra' },
        ]}
      />,
    );
    const bar = screen.getByRole('note', { name: 'Atajos del teclado' });
    expect(bar.textContent).toBe('Enter agrega el repuestoF9 cobra');
    expect([...bar.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Enter', 'F9']);
  });

  it('sin atajos no ocupa lugar', () => {
    const { container } = render(<ShortcutBar label="Atajos" hints={[]} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('EmptyState', () => {
  it('dice qué pasa y qué hacer, en una región de estado', () => {
    render(<EmptyState title="La venta está vacía." hint="Escribe el código y pulsa Enter." />);
    expect(screen.getByRole('status').textContent).toBe(
      'La venta está vacía.Escribe el código y pulsa Enter.',
    );
  });
});

function Keys(props: { onF2: () => void; enabled?: boolean }) {
  useShortcuts({ F2: props.onF2 }, props.enabled);
  return <input aria-label="campo" />;
}

describe('useShortcuts', () => {
  it('la tecla de función actúa también con el foco en un campo, y el navegador no hace la suya', () => {
    const onF2 = vi.fn();
    render(<Keys onF2={onF2} />);
    screen.getByLabelText('campo').focus();
    const event = new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true });
    screen.getByLabelText('campo').dispatchEvent(event);
    expect(onF2).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('con Ctrl, Alt o Meta, o apagado, no hace nada', () => {
    const onF2 = vi.fn();
    const { rerender } = render(<Keys onF2={onF2} />);
    fireEvent.keyDown(window, { key: 'F2', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'F2', altKey: true });
    fireEvent.keyDown(window, { key: 'F3' });
    rerender(<Keys onF2={onF2} enabled={false} />);
    fireEvent.keyDown(window, { key: 'F2' });
    expect(onF2).not.toHaveBeenCalled();
  });
});
