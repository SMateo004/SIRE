// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  json,
  meBody,
  openScreen,
  stubApi,
  type Handler,
} from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

beforeEach(() => {
  installFakeLocks();
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const ALL = [
  ...ADMIN_PERMISSIONS,
  'configuracion.gestionar',
  'tipo_cambio.gestionar',
  'reporte.ver',
];
const FRENOS = { id: '018f0000-0000-7000-8000-0000000000c1', name: 'Frenos', parentId: null };
const FILTROS = { id: '018f0000-0000-7000-8000-0000000000c2', name: 'Filtros', parentId: null };

const DEFAULT_TAXES = {
  iva: '0.1300',
  it: '0.0300',
  isDefault: true,
  validFrom: null,
  scheduled: null,
  history: [],
};
const SAVED_TAXES = {
  iva: '0.1300',
  it: '0.0400',
  isDefault: false,
  validFrom: '2026-11-22T12:00:00.000Z',
  scheduled: null,
  history: [],
};

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions)),
    'GET /configuracion/margen': () =>
      json({ globalMinMargin: '0.2000', belowMarginRequiresAuthorization: false }),
    'GET /categorias': () =>
      json([
        { ...FRENOS, minMargin: '0.2500' },
        { ...FILTROS, minMargin: null },
      ]),
    'GET /configuracion/impuestos': () => json(DEFAULT_TAXES),
    'GET /configuracion/reglas': () =>
      json([
        {
          name: 'voidWindow',
          label: 'Hasta cuándo se puede anular una venta',
          value: 'ANY_DATE',
          defaultValue: 'ANY_DATE',
          isDefault: true,
          options: [
            { value: 'ANY_DATE', label: 'Una venta de cualquier fecha' },
            { value: 'SAME_DAY', label: 'Solo una venta del día de hoy' },
          ],
        },
      ]),
    'GET /configuracion/tipo-cambio': () => json({ currency: 'USD', rate: null, updatedAt: null }),
    ...routes,
  });
}

const section = (name: string) => screen.findByRole('form', { name });

describe('configuración del ADMIN', () => {
  it('explica los tres niveles de margen y cuál manda, antes de los formularios', async () => {
    setUp(ALL);
    await openScreen('/configuracion', 'Configuración');
    const guide = await screen.findByRole('region', { name: 'Cómo se elige el margen mínimo' });
    const levels = within(guide)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('strong')?.textContent);
    expect(levels).toEqual([
      'Margen propio del producto.',
      'Margen de la categoría.',
      'Margen global.',
    ]);
    expect(within(guide).getByText(/Manda el primero que exista/)).toBeTruthy();
    // La guía va antes del margen global en la página.
    const form = await section('Margen mínimo global');
    expect(guide.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(form).getByText(/Nivel 3/)).toBeTruthy();
    expect(within(await section('Margen mínimo por categoría')).getByText(/Nivel 2/)).toBeTruthy();
  });

  it('margen global: muestra el vigente en % y guarda la tasa', async () => {
    const api = setUp(ALL, {
      'PUT /configuracion/margen-global': () =>
        json({ globalMinMargin: '0.2250', belowMarginRequiresAuthorization: false }),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Margen mínimo global');
    const field = within(form).getByLabelText<HTMLInputElement>('Margen mínimo global (%)');
    expect(field.value).toBe('20');
    fireEvent.change(field, { target: { value: '22.5' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar margen global' }));
    expect(await within(form).findByText('Guardado: 22,5 %.')).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/margen-global')[0]!.body).toEqual({
      minMargin: '0.2250',
    });
  });

  it('margen global fuera de rango no se envía', async () => {
    const api = setUp(ALL);
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Margen mínimo global');
    fireEvent.change(within(form).getByLabelText('Margen mínimo global (%)'), {
      target: { value: '150' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar margen global' }));
    expect(
      await within(form).findByText('Margen entre 0 y 99,99 %, con hasta 2 decimales.'),
    ).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/margen-global')).toHaveLength(0);
  });

  it('margen por categoría: uno se fija y otro se quita (vacío)', async () => {
    const api = setUp(ALL, {
      'PUT /categorias/': ({ path, body }) =>
        json({
          categoryId: path.split('/')[2],
          minMargin: (body as { minMargin: string | null }).minMargin,
        }),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Margen mínimo por categoría');
    const frenos = within(form).getByLabelText<HTMLInputElement>('Margen de Frenos (%)');
    expect(frenos.value).toBe('25');
    fireEvent.change(frenos, { target: { value: '' } });
    fireEvent.change(within(form).getByLabelText('Margen de Filtros (%)'), {
      target: { value: '30' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar márgenes por categoría' }));
    expect(await within(form).findByText('Guardados 2 cambios.')).toBeTruthy();
    expect(api.requests('PUT', '/categorias/').map((r) => [r.path, r.body])).toEqual([
      [`/categorias/${FRENOS.id}/margen-minimo`, { minMargin: null }],
      [`/categorias/${FILTROS.id}/margen-minimo`, { minMargin: '0.3000' }],
    ]);
  });

  it('interruptor de la autorización bajo el margen', async () => {
    const api = setUp(ALL, {
      'PUT /configuracion/alerta-margen': () =>
        json({ globalMinMargin: '0.2000', belowMarginRequiresAuthorization: true }),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Venta bajo el margen');
    const box = within(form).getByRole('checkbox', {
      name: 'Vender bajo el margen mínimo pide autorización',
    });
    expect((box as HTMLInputElement).checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar interruptor' }));
    expect(await within(form).findByText('Encendido: hace falta autorizar.')).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/alerta-margen')[0]!.body).toEqual({
      belowMarginRequiresAuthorization: true,
    });
  });

  it('impuestos: IVA e IT en %, con motivo; la API rechaza y se muestra el motivo', async () => {
    let calls = 0;
    const api = setUp(ALL, {
      'PUT /configuracion/impuestos': () =>
        ++calls === 1
          ? apiError(422, 'VALIDATION_ERROR', 'IVA más IT tiene que ser menor que 100 %')
          : json(SAVED_TAXES),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Impuestos');
    expect(
      within(form).getByText('Valores por defecto (D-04): todavía no se guardaron.'),
    ).toBeTruthy();
    expect(within(form).getByLabelText<HTMLInputElement>('IVA (%)').value).toBe('13');
    fireEvent.change(within(form).getByLabelText('IT (%)'), { target: { value: '4' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar impuestos' }));
    expect(await within(form).findByText('Escribe el motivo del cambio.')).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/impuestos')).toHaveLength(0);

    fireEvent.change(within(form).getByLabelText('Motivo del cambio de impuestos'), {
      target: { value: 'Nueva alícuota' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar impuestos' }));
    expect(await within(form).findByText('IVA más IT tiene que ser menor que 100 %')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar impuestos' }));
    expect(await within(form).findByText('Guardado: IVA 13 %, IT 4 %.')).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/impuestos')[1]!.body).toEqual({
      iva: '0.1300',
      it: '0.0400',
      reason: 'Nueva alícuota',
    });
    expect(
      within(form).getByText('Vigentes desde 22/11/2026, 08:00: IVA 13 %, IT 4 %.'),
    ).toBeTruthy();
  });

  it('impuestos: un cambio con fecha viaja en hora de Bolivia, queda programado y se anula con motivo', async () => {
    const scheduled = { iva: '0.1300', it: '0.0500', validFrom: '2026-12-01T12:00:00.000Z' };
    const api = setUp(ALL, {
      'GET /configuracion/impuestos': () => json(SAVED_TAXES),
      'PUT /configuracion/impuestos': () => json({ ...SAVED_TAXES, scheduled }),
      'POST /configuracion/impuestos/programado/anular': () => json(SAVED_TAXES),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Impuestos');
    await within(form).findByText('Vigentes desde 22/11/2026, 08:00: IVA 13 %, IT 4 %.');
    fireEvent.change(within(form).getByLabelText('IT (%)'), { target: { value: '5' } });
    fireEvent.change(within(form).getByLabelText('Rige desde (hora de Bolivia; vacío: desde ya)'), {
      target: { value: '2026-12-01T08:00' },
    });
    fireEvent.change(within(form).getByLabelText('Motivo del cambio de impuestos'), {
      target: { value: 'Ley nueva' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar impuestos' }));
    expect(
      await within(form).findByText('Programado: IVA 13 %, IT 5 % desde 01/12/2026, 08:00.'),
    ).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/impuestos')[0]!.body).toEqual({
      iva: '0.1300',
      it: '0.0500',
      reason: 'Ley nueva',
      validFrom: '2026-12-01T08:00:00-04:00',
    });

    const pending = await screen.findByRole('region', { name: 'Cambio de impuestos programado' });
    fireEvent.click(within(pending).getByRole('button', { name: 'Anular cambio programado' }));
    expect(await within(pending).findByText('Escribe el motivo del cambio.')).toBeTruthy();
    expect(api.requests('POST', '/configuracion/impuestos/programado/anular')).toHaveLength(0);
    fireEvent.change(within(pending).getByLabelText('Motivo para anular el cambio programado'), {
      target: { value: 'Se postergó' },
    });
    fireEvent.click(within(pending).getByRole('button', { name: 'Anular cambio programado' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Cambio de impuestos programado' })).toBeNull(),
    );
    expect(api.requests('POST', '/configuracion/impuestos/programado/anular')[0]!.body).toEqual({
      reason: 'Se postergó',
    });
  });

  it('tipo de cambio de referencia, con motivo', async () => {
    const api = setUp(ALL, {
      'PUT /configuracion/tipo-cambio': () =>
        json({ currency: 'USD', rate: '6.9600', updatedAt: '2026-11-22T12:00:00.000Z' }),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await section('Tipo de cambio de referencia');
    expect(within(form).getByText('Sin tipo de cambio cargado.')).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Bolivianos por 1 USD'), {
      target: { value: '6.96' },
    });
    fireEvent.change(within(form).getByLabelText('Motivo del tipo de cambio'), {
      target: { value: 'Oficial' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar tipo de cambio' }));
    expect(await within(form).findByText('Vigente: Bs 6,9600 por dólar.')).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/tipo-cambio')[0]!.body).toEqual({
      rate: '6.96',
      reason: 'Oficial',
    });
  });

  it('solo tipo_cambio.gestionar: solo esa sección, y no pide márgenes ni impuestos', async () => {
    const api = setUp(['tipo_cambio.gestionar']);
    await openScreen('/configuracion', 'Configuración');
    await section('Tipo de cambio de referencia');
    await waitFor(() => expect(api.requests('GET', '/configuracion/tipo-cambio')).toHaveLength(1));
    for (const name of [
      'Margen mínimo global',
      'Margen mínimo por categoría',
      'Venta bajo el margen',
      'Impuestos',
    ]) {
      expect(screen.queryByRole('form', { name })).toBeNull();
    }
    expect(api.requests('GET', '/configuracion/margen')).toHaveLength(0);
    expect(api.requests('GET', '/configuracion/impuestos')).toHaveLength(0);
  });

  it('una carga que llega tarde no pisa lo que el usuario ya editó; lo no tocado sí se carga', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const late =
      (body: unknown): Handler =>
      async () => {
        await gate;
        return json(body);
      };
    const api = setUp(ALL, {
      'GET /configuracion/margen': late({
        globalMinMargin: '0.2000',
        belowMarginRequiresAuthorization: false,
      }),
      'GET /categorias': late([{ ...FRENOS, minMargin: '0.2500' }]),
      'GET /configuracion/impuestos': late(DEFAULT_TAXES),
      'PUT /configuracion/margen-global': () =>
        json({ globalMinMargin: '0.2500', belowMarginRequiresAuthorization: false }),
    });
    await openScreen('/configuracion', 'Configuración');
    const global = await section('Margen mínimo global');
    const margin = within(global).getByLabelText<HTMLInputElement>('Margen mínimo global (%)');
    fireEvent.change(margin, { target: { value: '25' } });
    const box = within(await section('Venta bajo el margen')).getByRole<HTMLInputElement>(
      'checkbox',
      { name: 'Vender bajo el margen mínimo pide autorización' },
    );
    fireEvent.click(box);
    const taxes = await section('Impuestos');
    const iva = within(taxes).getByLabelText<HTMLInputElement>('IVA (%)');
    fireEvent.change(iva, { target: { value: '14' } });

    release();
    // La carga terminó: lo que nadie tocó toma el valor cargado.
    const it = within(taxes).getByLabelText<HTMLInputElement>('IT (%)');
    await waitFor(() => expect(it.value).toBe('3'));
    const frenos = within(
      await section('Margen mínimo por categoría'),
    ).getByLabelText<HTMLInputElement>('Margen de Frenos (%)');
    expect(frenos.value).toBe('25');
    // Lo editado antes de que llegara la carga se queda.
    expect(margin.value).toBe('25');
    expect(box.checked).toBe(true);
    expect(iva.value).toBe('14');

    fireEvent.click(within(global).getByRole('button', { name: 'Guardar margen global' }));
    expect(await within(global).findByText('Guardado: 25 %.')).toBeTruthy();
    expect(api.requests('PUT', '/configuracion/margen-global')[0]!.body).toEqual({
      minMargin: '0.2500',
    });
  });
});

describe('reglas del negocio', () => {
  it('muestra la regla con su valor por defecto y la cambia con motivo', async () => {
    const api = setUp(ALL, {
      'PUT /configuracion/reglas/voidWindow': () =>
        json([
          {
            name: 'voidWindow',
            label: 'Hasta cuándo se puede anular una venta',
            value: 'SAME_DAY',
            defaultValue: 'ANY_DATE',
            isDefault: false,
            options: [
              { value: 'ANY_DATE', label: 'Una venta de cualquier fecha' },
              { value: 'SAME_DAY', label: 'Solo una venta del día de hoy' },
            ],
          },
        ]),
    });
    await openScreen('/configuracion', 'Configuración');
    const form = await screen.findByRole('form', {
      name: 'Hasta cuándo se puede anular una venta',
    });
    fireEvent.change(within(form).getByLabelText('Hasta cuándo se puede anular una venta'), {
      target: { value: 'SAME_DAY' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar regla' }));
    expect(await within(form).findByText('Escribe el motivo del cambio.')).toBeTruthy();
    fireEvent.change(
      within(form).getByLabelText('Motivo del cambio de «Hasta cuándo se puede anular una venta»'),
      { target: { value: 'pedido del dueño' } },
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Guardar regla' }));
    await waitFor(() =>
      expect(api.requests('PUT', '/configuracion/reglas/voidWindow')).toHaveLength(1),
    );
    expect(api.requests('PUT', '/configuracion/reglas/voidWindow')[0]!.body).toEqual({
      value: 'SAME_DAY',
      reason: 'pedido del dueño',
    });
  });
});
