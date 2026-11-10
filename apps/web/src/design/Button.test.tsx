// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Button } from './Button';

afterEach(cleanup);

describe('Button', () => {
  it('no envía formularios salvo que se pida', () => {
    render(<Button>Guardar</Button>);

    expect(screen.getByRole('button', { name: 'Guardar' }).getAttribute('type')).toBe('button');
  });

  it('respeta el tipo submit', () => {
    render(<Button type="submit">Entrar</Button>);

    expect(screen.getByRole('button', { name: 'Entrar' }).getAttribute('type')).toBe('submit');
  });

  it('cargando queda deshabilitado y se anuncia como ocupado', () => {
    render(<Button loading>Guardar</Button>);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar' });

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('sin carga no marca ocupado ni deshabilitado', () => {
    render(<Button>Guardar</Button>);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar' });

    expect(button.disabled).toBe(false);
    expect(button.hasAttribute('aria-busy')).toBe(false);
  });
});
