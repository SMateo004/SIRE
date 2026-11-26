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
  SC1,
  SC2,
  SELLER_PERMISSIONS,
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
  vi.restoreAllMocks();
});

const ID = '018f0000-0000-7000-8000-0000000000e1';
const IMPORTER = ['importacion.ejecutar'];

const batch = (over: Record<string, unknown> = {}) => ({
  id: ID,
  branchId: SC1.id,
  fileName: 'repuestos.xlsx',
  format: 'xlsx',
  status: 'VALIDATED',
  rowCount: 3,
  errorCount: 0,
  warningCount: 1,
  newBrands: [{ name: 'Marca Nueva', rows: 2 }],
  newCategories: [],
  newLocations: [
    { name: 'A-1', rows: 2 },
    { name: 'B-2', rows: 1 },
  ],
  acceptedLocations: [],
  createdAt: '2026-11-23T14:00:00.000Z',
  appliedAt: null,
  appliedSummary: null,
  revertedAt: null,
  revertReason: null,
  summary: { newProducts: 3, existingProducts: 0, units: 9, totalCost: '120.50', canApply: true },
  ...over,
});
// La lista de lotes no trae el resumen.
const header = Object.fromEntries(Object.entries(batch()).filter(([k]) => k !== 'summary'));

const issues = (n: number, from = 0) => ({
  items: Array.from({ length: Math.min(50, n - from) }, (_, i) => ({
    rowNumber: from + i + 2,
    field: 'unitCost',
    severity: 'ERROR',
    code: 'INVALID_COST',
    message: 'Falta el costo unitario o no es mayor que 0: sin costo no se carga stock.',
  })),
  total: n,
});

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions, { branches: [SC1, SC2] })),
    'GET /importaciones': () => json([]),
    [`GET /importaciones/${ID}`]: () => json(batch()),
    [`GET /importaciones/${ID}/incidencias`]: () => json(issues(0)),
    ...routes,
  });
}

const chooseFile = (name: string) => {
  const input = screen.getByLabelText<HTMLInputElement>('Archivo de la plantilla (.xlsx o .csv)');
  fireEvent.change(input, { target: { files: [new File(['contenido'], name)] } });
};

describe('pantalla de importación', () => {
  it('sin importacion.ejecutar no se ofrece ni se pide nada', async () => {
    const api = setUp(SELLER_PERMISSIONS);
    await openScreen('/importacion', 'Importación');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
    expect(api.requests('GET', '/importaciones')).toHaveLength(0);
  });

  it('subir: el archivo viaja crudo con su tipo y la sucursal elegida; sin archivo no se envía', async () => {
    const api = setUp(IMPORTER, { 'POST /importaciones': () => json(batch(), 201) });
    await openScreen('/importacion', 'Importación');
    const form = await screen.findByRole('form', { name: 'Subir archivo' });
    expect(
      within(form).getByRole('link', { name: 'Descargar la plantilla' }).getAttribute('href'),
    ).toBe('/plantilla-productos.xlsx');
    fireEvent.click(within(form).getByRole('button', { name: 'Validar archivo' }));
    expect(await within(form).findByText('Elige el archivo de la plantilla.')).toBeTruthy();
    expect(api.requests('POST', '/importaciones')).toHaveLength(0);

    chooseFile('repuestos.xlsx');
    fireEvent.change(within(form).getByLabelText('Sucursal del stock inicial'), {
      target: { value: SC2.id },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Validar archivo' }));
    await screen.findByRole('article', { name: 'Lote repuestos.xlsx' });
    const [sent] = api.requests('POST', '/importaciones');
    expect(sent!.path).toBe(`/importaciones?archivo=repuestos.xlsx&branchId=${SC2.id}`);
    expect(sent!.contentType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(sent!.body).toBeInstanceOf(File);
  });

  it('un archivo rechazado muestra el motivo de la API', async () => {
    setUp(IMPORTER, {
      'POST /importaciones': () =>
        apiError(422, 'HEADER_MISMATCH', 'Las columnas no son las de la plantilla'),
    });
    await openScreen('/importacion', 'Importación');
    chooseFile('otro.csv');
    fireEvent.click(screen.getByRole('button', { name: 'Validar archivo' }));
    expect(await screen.findByText('Las columnas no son las de la plantilla')).toBeTruthy();
  });

  it('el reporte por fila: columna con su nombre, filtro de severidad y páginas de 50', async () => {
    const api = setUp(IMPORTER, {
      'GET /importaciones': () => json([header]),
      [`GET /importaciones/${ID}/incidencias`]: (r) => {
        const from = Number(new URL(`http://x${r.path}`).searchParams.get('desde'));
        return json(issues(60, from));
      },
    });
    await openScreen('/importacion', 'Importación');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver repuestos.xlsx' }));
    const table = await screen.findByRole('table', { name: 'Incidencias por fila' });
    expect(within(table).getAllByRole('row')).toHaveLength(51);
    expect(within(table).getAllByRole('row')[1]!.textContent).toBe(
      '2Costo unitarioErrorFalta el costo unitario o no es mayor que 0: sin costo no se carga stock.',
    );
    expect(screen.getByText('Mostrando 1 a 50 de 60.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Siguientes' }));
    expect(await screen.findByText('Mostrando 51 a 60 de 60.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Mostrar'), { target: { value: 'ERROR' } });
    await waitFor(() =>
      expect(api.requests('GET', `/importaciones/${ID}/incidencias`).at(-1)!.path).toBe(
        `/importaciones/${ID}/incidencias?desde=0&limite=50&severidad=ERROR`,
      ),
    );
  });

  it('aplicar pide aceptar antes las ubicaciones nuevas; manda las marcas tildadas', async () => {
    let accepted: string[] = [];
    const api = setUp([...IMPORTER, 'producto.ver_costo'], {
      'GET /importaciones': () => json([header]),
      [`GET /importaciones/${ID}`]: () => json(batch({ acceptedLocations: accepted })),
      [`POST /importaciones/${ID}/ubicaciones`]: (r) => {
        accepted = (r.body as { locations: string[] }).locations;
        return json(batch({ acceptedLocations: accepted }));
      },
      [`POST /importaciones/${ID}/aplicar`]: () =>
        json({ createdProducts: 3, skippedRows: 0, units: 9, movements: 3 }),
    });
    await openScreen('/importacion', 'Importación');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver repuestos.xlsx' }));
    const panel = await screen.findByRole('article', { name: 'Lote repuestos.xlsx' });
    expect(within(panel).getByText('Total valorizado: Bs 120,50.')).toBeTruthy();
    const apply = within(panel).getByRole('button', { name: 'Aplicar lote' });
    expect(apply).toHaveProperty('disabled', true);
    expect(within(panel).getByText('Acepta las ubicaciones nuevas antes de aplicar.')).toBeTruthy();

    fireEvent.click(within(panel).getByLabelText('A-1 (2 filas)'));
    fireEvent.click(within(panel).getByLabelText('B-2 (1 fila)'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Aceptar ubicaciones' }));
    await waitFor(() => expect(apply).toHaveProperty('disabled', false));
    expect(api.requests('POST', `/importaciones/${ID}/ubicaciones`)[0]!.body).toEqual({
      locations: ['A-1', 'B-2'],
    });

    fireEvent.click(within(panel).getByLabelText('Marca Nueva (2 filas)'));
    fireEvent.click(apply);
    expect(
      await screen.findByText('Lote aplicado: 3 productos y 3 movimientos de stock inicial.'),
    ).toBeTruthy();
    expect(api.requests('POST', `/importaciones/${ID}/aplicar`)[0]!.body).toEqual({
      acceptBrands: ['Marca Nueva'],
      acceptCategories: [],
    });
  });

  it('sin producto.ver_costo no se muestra el total valorizado, aunque llegara', async () => {
    setUp(IMPORTER, { 'GET /importaciones': () => json([header]) });
    await openScreen('/importacion', 'Importación');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver repuestos.xlsx' }));
    await screen.findByRole('article', { name: 'Lote repuestos.xlsx' });
    expect(screen.queryByText(/Total valorizado/)).toBeNull();
  });

  it('revertir: solo con importacion.revertir, con motivo y confirmación', async () => {
    const applied = { ...header, status: 'APPLIED', appliedAt: '2026-11-23T15:00:00.000Z' };
    setUp(IMPORTER, { 'GET /importaciones': () => json([applied]) });
    await openScreen('/importacion', 'Importación');
    await screen.findByRole('table', { name: 'Lotes de importación' });
    expect(screen.queryByRole('form', { name: 'Revertir un lote' })).toBeNull();
    cleanup();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const api = setUp([...ADMIN_PERMISSIONS, 'importacion.ejecutar', 'importacion.revertir'], {
      'GET /importaciones': () => json([applied]),
      [`POST /importaciones/${ID}/revertir`]: () =>
        json({ cancelledMovements: 3, discontinuedProducts: 3 }),
    });
    await openScreen('/importacion', 'Importación');
    const form = await screen.findByRole('form', { name: 'Revertir un lote' });
    fireEvent.change(await within(form).findByLabelText('Lote que se revierte'), {
      target: { value: ID },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Revertir lote' }));
    expect(await within(form).findByText('Escribe el motivo de la reversión.')).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText('Motivo de la reversión'), {
      target: { value: 'Sucursal equivocada' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Revertir lote' }));
    expect(
      await within(form).findByText(
        'Lote revertido: 3 movimientos anulados y 3 productos discontinuados.',
      ),
    ).toBeTruthy();
    expect(api.requests('POST', `/importaciones/${ID}/revertir`)[0]!.body).toEqual({
      reason: 'Sucursal equivocada',
    });
  });
});
