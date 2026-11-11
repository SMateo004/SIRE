// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Countdown } from './Countdown';

const NOW = Date.UTC(2026, 0, 1);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function shown() {
  return screen.getByRole('timer').textContent;
}

describe('Countdown', () => {
  it('baja hasta cero y avisa una sola vez', () => {
    const onDone = vi.fn();
    render(<Countdown until={NOW + 3000} onDone={onDone} />);
    expect(shown()).toBe('3 s');

    advance(1000);
    expect(shown()).toBe('2 s');
    advance(1000);
    expect(shown()).toBe('1 s');
    expect(onDone).not.toHaveBeenCalled();

    advance(1000);
    expect(shown()).toBe('0 s');
    expect(onDone).toHaveBeenCalledTimes(1);

    advance(5000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('redondea hacia arriba: no muestra cero mientras falta tiempo', () => {
    const onDone = vi.fn();
    render(<Countdown until={NOW + 500} onDone={onDone} />);

    expect(shown()).toBe('1 s');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('no se atrasa si los timers se espacian, como en una pestaña de fondo', () => {
    render(<Countdown until={NOW + 5000} onDone={vi.fn()} />);

    act(() => {
      vi.setSystemTime(NOW + 4000);
    });
    advance(250);

    expect(shown()).toBe('1 s');
  });

  it('una hora límite nueva reinicia la cuenta', () => {
    const onDone = vi.fn();
    const { rerender } = render(<Countdown until={NOW + 1000} onDone={onDone} />);
    advance(1000);
    expect(onDone).toHaveBeenCalledTimes(1);

    rerender(<Countdown until={NOW + 3000} onDone={onDone} />);

    expect(shown()).toBe('2 s');
    advance(2000);
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('una función onDone nueva no reinicia la cuenta y es la que se llama', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Countdown until={NOW + 1000} onDone={first} />);

    rerender(<Countdown until={NOW + 1000} onDone={second} />);
    advance(1000);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('ya en cero, un render con otra función onDone no vuelve a avisar', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Countdown until={NOW + 1000} onDone={first} />);
    advance(1000);

    rerender(<Countdown until={NOW + 1000} onDone={second} />);
    advance(1000);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('no se corta entre el número y su unidad al saltar de línea', () => {
    render(<Countdown until={NOW + 90_000} onDone={vi.fn()} />);

    expect(shown()).not.toMatch(/ /);
  });

  it('muestra minutos desde los 60 segundos', () => {
    render(<Countdown until={NOW + 90_000} onDone={vi.fn()} />);

    expect(shown()).toBe('1:30 min');
  });

  it('al desmontarse detiene el timer y no avisa', () => {
    const onDone = vi.fn();
    const { unmount } = render(<Countdown until={NOW + 1000} onDone={onDone} />);

    unmount();
    vi.advanceTimersByTime(2000);

    expect(vi.getTimerCount()).toBe(0);
    expect(onDone).not.toHaveBeenCalled();
  });
});
