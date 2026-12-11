// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  stubApi,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';
import { attributeMissing, hasDuplicates, parseOptions } from './attributes-rules';

beforeEach(() => {
  installFakeLocks();
  installDialogPolyfill();
});
afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const ME = ['atributo.gestionar'];
const FRENOS = { id: '018f0000-0000-7000-8000-0000000000d1', name: 'Frenos', parentId: null };
const attr = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  key: 'material',
  label: 'Material',
  dataType: 'LIST',
  unitLabel: null,
  options: ['Acero', 'Aluminio'],
  required: false,
  filterable: true,
  categoryIds: [],
  productCount: 0,
  ...over,
});

describe('reglas de atributos', () => {
  it('las opciones se leen una por línea, sin vacías ni repetidas', () => {
    expect(parseOptions(' Acero \n\nAluminio\n')).toEqual(['Acero', 'Aluminio']);
    expect(hasDuplicates(['Acero', 'acero'])).toBe(true);
    expect(hasDuplicates(['Acero', 'Aluminio'])).toBe(false);
  });
  it('una lista con valores repetidos o sin valores no se puede guardar', () => {
    const list = {
      creating: true,
      key: 'lado',
      label: 'Lado',
      dataType: 'LIST' as const,
      optionsText: '',
      reason: '',
    };
    expect(attributeMissing({ ...list, optionsText: ['Izq', 'izq'].join('\n') })).toHaveLength(1);
    expect(attributeMissing({ ...list, optionsText: '' })).toHaveLength(1);
    expect(attributeMissing({ ...list, optionsText: ['Izq', 'Der'].join('\n') })).toEqual([]);
  });
  it('dice lo que falta al crear y al editar', () => {
    const base = {
      creating: true,
      key: '',
      label: '',
      dataType: 'LIST' as const,
      optionsText: '',
      reason: '',
    };
    expect(attributeMissing(base)).toHaveLength(3);
    expect(attributeMissing({ ...base, key: 'Mayus' })).toHaveLength(3);
    expect(attributeMissing({ ...base, key: 'largo', label: 'Largo', dataType: 'NUMBER' })).toEqual(
      [],
    );
    expect(
      attributeMissing({ ...base, creating: false, key: '', label: 'x', dataType: 'TEXT' }),
    ).toHaveLength(1);
    expect(
      attributeMissing({ ...base, creating: false, label: 'x', dataType: 'TEXT', reason: 'ok!' }),
    ).toEqual([]);
  });
});

describe('atributos', () => {
  it('lista los atributos con sus reglas y cuántos productos los usan', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /categorias': () => json([FRENOS]),
      'GET /atributos': () =>
        json([attr({ required: true, categoryIds: [FRENOS.id], productCount: 3 })]),
    });
    await openScreen('/atributos', 'Atributos');
    const table = await screen.findByRole('table', { name: 'Atributos definidos' });
    expect(within(table).getByText(/Acero, Aluminio/)).toBeTruthy();
    expect(
      within(table).getByText(/Obligatorio · Filtra en el buscador · Solo 1 categoría/),
    ).toBeTruthy();
    expect(within(table).getByText('3')).toBeTruthy();
  });

  it('crear: lo que falta se ve y el cuerpo va a la API con las opciones limpias', async () => {
    const created = attr();
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /categorias': () => json([FRENOS]),
      'GET /atributos': () => json([]),
      'POST /atributos': () => json(created, 201),
    });
    await openScreen('/atributos', 'Atributos');
    fireEvent.click(await screen.findByRole('button', { name: 'Crear atributo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Crear atributo' });
    expect(within(dialog).getByRole('button', { name: 'Guardar' }).hasAttribute('disabled')).toBe(
      true,
    );
    fireEvent.change(within(dialog).getByLabelText(/^Clave/), { target: { value: 'material' } });
    fireEvent.change(within(dialog).getByLabelText('Nombre que ve el vendedor'), {
      target: { value: 'Material' },
    });
    fireEvent.change(within(dialog).getByLabelText('Tipo'), { target: { value: 'LIST' } });
    fireEvent.change(within(dialog).getByLabelText(/^Valores permitidos/), {
      target: { value: 'Acero\n\n Aluminio ' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Frenos' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Atributo guardado.')).toBeTruthy();
    expect(api.requests('POST', '/atributos')[0]?.body).toEqual({
      key: 'material',
      dataType: 'LIST',
      label: 'Material',
      unitLabel: null,
      options: ['Acero', 'Aluminio'],
      required: false,
      filterable: false,
      categoryIds: [FRENOS.id],
    });
  });

  it('un tipo que no es lista no manda valores aunque se hubieran escrito antes', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /categorias': () => json([]),
      'GET /atributos': () => json([]),
      'POST /atributos': () => json(attr({ key: 'largo', dataType: 'NUMBER', options: null }), 201),
    });
    await openScreen('/atributos', 'Atributos');
    fireEvent.click(await screen.findByRole('button', { name: 'Crear atributo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Crear atributo' });
    fireEvent.change(within(dialog).getByLabelText(/^Clave/), { target: { value: 'largo' } });
    fireEvent.change(within(dialog).getByLabelText('Nombre que ve el vendedor'), {
      target: { value: 'Largo' },
    });
    fireEvent.change(within(dialog).getByLabelText('Tipo'), { target: { value: 'LIST' } });
    fireEvent.change(within(dialog).getByLabelText(/^Valores permitidos/), {
      target: { value: 'Uno' },
    });
    fireEvent.change(within(dialog).getByLabelText('Tipo'), { target: { value: 'NUMBER' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Atributo guardado.');
    expect(api.requests('POST', '/atributos')[0]?.body).toMatchObject({
      dataType: 'NUMBER',
      options: null,
    });
  });

  it('editar pide motivo, no deja cambiar el tipo y dice el error de la API', async () => {
    const a = attr({ productCount: 2 });
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /categorias': () => json([FRENOS]),
      'GET /atributos': () => json([a]),
      [`PUT /atributos/${a.id}`]: () =>
        apiError(409, 'OPTION_IN_USE', 'Hay productos que usan «Acero».'),
    });
    await openScreen('/atributos', 'Atributos');
    fireEvent.click(await screen.findByRole('button', { name: 'Editar Material' }));
    const dialog = await screen.findByRole('dialog', { name: 'Editar el atributo Material' });
    expect(within(dialog).getByLabelText<HTMLSelectElement>('Tipo').disabled).toBe(true);
    expect(within(dialog).queryByLabelText(/^Clave/)).toBeNull();
    const save = within(dialog).getByRole('button', { name: 'Guardar' });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Valores permitidos/), {
      target: { value: 'Aluminio' },
    });
    fireEvent.change(within(dialog).getByLabelText('Motivo (obligatorio)'), {
      target: { value: 'Sin acero' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(await within(dialog).findByText('Hay productos que usan «Acero».')).toBeTruthy();
    expect(api.requests('PUT', `/atributos/${a.id}`)[0]?.body).toMatchObject({
      options: ['Aluminio'],
      reason: 'Sin acero',
    });
  });

  it('quitar: con productos no se ofrece; sin productos pide motivo', async () => {
    const used = attr({ productCount: 2 });
    const free = attr({ key: 'nota', label: 'Nota', dataType: 'TEXT', options: null });
    const api = stubApi({
      'GET /auth/me': () => json(meBody(ME)),
      'GET /categorias': () => json([]),
      'GET /atributos': () => json([used, free]),
      [`DELETE /atributos/${free.id}`]: () => new Response(null, { status: 204 }),
    });
    await openScreen('/atributos', 'Atributos');
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar Material' }));
    const blocked = await screen.findByRole('dialog', { name: '¿Quitar el atributo Material?' });
    expect(within(blocked).getByText('Lo usan 2 productos: no se pueden quitar.')).toBeTruthy();
    expect(within(blocked).queryByRole('button', { name: 'Sí, quitar' })).toBeNull();
    fireEvent.click(within(blocked).getByRole('button', { name: 'Cerrar' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Quitar Nota' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Quitar el atributo Nota?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, quitar' }));
    expect(within(dialog).getByText('El motivo (3 letras o más).')).toBeTruthy();
    expect(api.requests('DELETE', `/atributos/${free.id}`)).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Motivo (obligatorio)'), {
      target: { value: 'Ya no se usa' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, quitar' }));
    await waitFor(() => expect(screen.getByText('Atributo quitado.')).toBeTruthy());
    expect(api.requests('DELETE', `/atributos/${free.id}`)[0]?.body).toEqual({
      reason: 'Ya no se usa',
    });
  });
});
