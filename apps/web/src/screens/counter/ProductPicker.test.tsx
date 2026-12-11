// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, stubApi } from '../../testing/api-stub';
import { item, searchBody } from '../../testing/catalog-fixtures';
import { ProductPicker } from './ProductPicker';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setUp(onlySellable = true) {
  const onPick = vi.fn();
  const items = [
    item({ name: 'Bujía iridio Kalmar' }),
    item({ name: 'Bujía platino Kalmar', price: null }),
    item({ name: 'Bujía cobre Kalmar' }),
  ];
  const api = stubApi({ 'GET /catalog/search': () => json(searchBody(items)) });
  render(<ProductPicker label="Agregar repuesto" onPick={onPick} onlySellable={onlySellable} />);
  const box = screen.getByRole('combobox', { name: 'Agregar repuesto' });
  return { onPick, items, api, box };
}

const key = (element: HTMLElement, name: string) => fireEvent.keyDown(element, { key: name });

describe('selector de productos por teclado', () => {
  it('Enter busca; Enter otra vez agrega el primero; el cuadro queda listo para el siguiente', async () => {
    const { onPick, items, box } = setUp();
    fireEvent.change(box, { target: { value: 'bujia' } });
    key(box, 'Enter');
    await screen.findByRole('option', { name: /Bujía iridio Kalmar/ });
    expect(box.getAttribute('aria-expanded')).toBe('true');

    key(box, 'Enter');

    expect(onPick).toHaveBeenCalledWith(items[0]);
    expect((box as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('las flechas mueven la opción activa y se saltan las que no se pueden vender', async () => {
    const { onPick, items, box } = setUp();
    fireEvent.change(box, { target: { value: 'bujia' } });
    key(box, 'Enter');
    await screen.findByRole('listbox');
    const pending = screen.getByRole('option', { name: /Bujía platino Kalmar/ });
    expect(pending.getAttribute('aria-disabled')).toBe('true');
    expect(pending.textContent).toContain('Precio pendiente');

    key(box, 'ArrowDown');

    const active = box.getAttribute('aria-activedescendant');
    expect(document.getElementById(active!)!.textContent).toContain('Bujía cobre Kalmar');
    key(box, 'Enter');
    expect(onPick).toHaveBeenCalledWith(items[2]);
  });

  it('cambiar el texto después de buscar vuelve a buscar con Enter, no agrega', async () => {
    const { onPick, api, box } = setUp();
    fireEvent.change(box, { target: { value: 'bujia' } });
    key(box, 'Enter');
    await screen.findByRole('listbox');
    fireEvent.change(box, { target: { value: 'bujia cobre' } });
    key(box, 'Enter');
    await vi.waitFor(() => expect(api.requests('GET', '/catalog/search')).toHaveLength(2));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('Escape cierra la lista; un clic en una opción la agrega', async () => {
    const { onPick, items, box } = setUp();
    fireEvent.change(box, { target: { value: 'bujia' } });
    key(box, 'Enter');
    await screen.findByRole('listbox');
    key(box, 'Escape');
    expect(screen.queryByRole('listbox')).toBeNull();

    key(box, 'Enter');
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Bujía cobre Kalmar/ }));
    expect(onPick).toHaveBeenCalledWith(items[2]);
  });

  it('para una compra también se eligen productos sin precio', async () => {
    const { onPick, items, box } = setUp(false);
    fireEvent.change(box, { target: { value: 'bujia' } });
    key(box, 'Enter');
    await screen.findByRole('listbox');
    key(box, 'ArrowDown');
    key(box, 'Enter');
    expect(onPick).toHaveBeenCalledWith(items[1]);
  });

  it('sin resultados lo dice', async () => {
    stubApi({ 'GET /catalog/search': () => json(searchBody([])) });
    render(<ProductPicker label="Agregar repuesto" onPick={vi.fn()} />);
    const box = screen.getByRole('combobox', { name: 'Agregar repuesto' });
    fireEvent.change(box, { target: { value: 'nada' } });
    key(box, 'Enter');
    expect(await screen.findByText('No hay repuestos para «nada».')).toBeTruthy();
  });
});
