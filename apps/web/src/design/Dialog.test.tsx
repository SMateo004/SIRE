// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

// jsdom no implementa showModal ni close: estos dobles comprueban cómo los usa el componente.
// Que el foco quede dentro y vuelva lo hace el navegador, y se prueba en uno real.
const connectedOnClose: boolean[] = [];
const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
});
const close = vi.fn(function (this: HTMLDialogElement) {
  connectedOnClose.push(this.isConnected);
  this.removeAttribute('open');
});

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = close;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  connectedOnClose.length = 0;
});

function element(container: HTMLElement) {
  return container.querySelector('dialog') as HTMLDialogElement;
}

function dialog(open: boolean, onClose: () => void = vi.fn()) {
  return (
    <Dialog open={open} onClose={onClose} title="Confirmar salida">
      <p>Contenido sensible</p>
    </Dialog>
  );
}

function fireClose(target: HTMLDialogElement) {
  act(() => {
    target.dispatchEvent(new Event('close'));
  });
}

describe('Dialog', () => {
  it('cerrado no abre nada ni deja su contenido en el DOM', () => {
    render(dialog(false));

    expect(showModal).not.toHaveBeenCalled();
    expect(screen.queryByText('Contenido sensible')).toBeNull();
  });

  it('abre como modal y se nombra con su título', () => {
    render(dialog(true));

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Confirmar salida' })).toBeTruthy();
    expect(screen.getByText('Contenido sensible')).toBeTruthy();
  });

  it('al cerrarse llama a close y saca el contenido del DOM', () => {
    const { rerender } = render(dialog(true));

    rerender(dialog(false));

    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Contenido sensible')).toBeNull();
  });

  it('avisa al padre cuando el navegador lo cierra, por ejemplo con Esc', () => {
    const onClose = vi.fn();
    const { container } = render(dialog(true, onClose));
    const target = element(container);

    target.removeAttribute('open');
    fireClose(target);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignora un evento close si el diálogo sigue abierto (StrictMode)', () => {
    const onClose = vi.fn();
    const { container } = render(dialog(true, onClose));

    fireClose(element(container));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('no avisa al padre del cierre que el mismo padre pidió', () => {
    const onClose = vi.fn();
    const { container, rerender } = render(dialog(true, onClose));

    rerender(dialog(false, onClose));
    fireClose(element(container));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('si se desmonta abierto, cierra antes de salir del documento para devolver el foco', () => {
    const { unmount } = render(dialog(true));

    unmount();

    expect(connectedOnClose).toEqual([true]);
  });
});
