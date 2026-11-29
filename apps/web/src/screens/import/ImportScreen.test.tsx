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
  newVehicles: [{ name: 'Toyota Corolla 2008-2013', rows: 2 }],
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

// Trabajo de aplicación en segundo plano (MW-20).
const job = (over: Record<string, unknown> = {}) => ({
  id: '018f0000-0000-7000-8000-0000000000f1',
  batchId: ID,
  status: 'QUEUED',
  totalRows: 3,
  processedRows: 0,
  summary: null,
  error: null,
  createdAt: '2026-11-24T14:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  ...over,
});
const SUCCEEDED = job({
  status: 'SUCCEEDED',
  processedRows: 3,
  summary: { createdProducts: 3, skippedRows: 0, units: 9, movements: 3 },
  finishedAt: '2026-11-24T14:01:00.000Z',
});

// Trabajo de reversión en segundo plano (MW-21).
const revertJob = (over: Record<string, unknown> = {}) =>
  job({ id: '018f0000-0000-7000-8000-0000000000f2', kind: 'REVERT', ...over });

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions, { branches: [SC1, SC2] })),
    'GET /importaciones': () => json([]),
    [`GET /importaciones/${ID}`]: () => json(batch()),
    [`GET /importaciones/${ID}/incidencias`]: () => json(issues(0)),
    // Sin pedido de aplicación todavía.
    [`GET /importaciones/${ID}/aplicacion`]: () => apiError(404, 'NOT_FOUND'),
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

  it('aplicar pide aceptar antes las ubicaciones nuevas; manda las marcas tildadas y muestra el progreso hasta el final', async () => {
    let accepted: string[] = [];
    // Lo que devuelve cada consulta del trabajo, en orden; la última se repite.
    const polls = [
      job({ status: 'RUNNING', processedRows: 1, startedAt: '2026-11-24T14:00:01.000Z' }),
    ];
    let applied = false;
    const api = setUp([...IMPORTER, 'producto.ver_costo'], {
      'GET /importaciones': () => json([header]),
      [`GET /importaciones/${ID}`]: () => json(batch({ acceptedLocations: accepted })),
      [`POST /importaciones/${ID}/ubicaciones`]: (r) => {
        accepted = (r.body as { locations: string[] }).locations;
        return json(batch({ acceptedLocations: accepted }));
      },
      [`POST /importaciones/${ID}/aplicar`]: () => {
        applied = true;
        return json(job(), 202);
      },
      [`GET /importaciones/${ID}/aplicacion`]: () =>
        applied ? json(polls.length > 1 ? polls.shift() : polls[0]) : apiError(404, 'NOT_FOUND'),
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
    // Los vehículos nuevos de la hoja Compatibilidad se aceptan igual que las marcas (PD-14).
    expect(
      within(panel).getByRole('group', { name: 'Vehículos nuevos que se crearán' }),
    ).toBeTruthy();
    fireEvent.click(within(panel).getByLabelText('Toyota Corolla 2008-2013 (2 filas)'));
    fireEvent.click(apply);
    // En cola y después corriendo: el progreso se ve y no se puede pedir otra vez.
    expect(await within(panel).findByText('Aplicando el lote: 0 de 3 filas.')).toBeTruthy();
    expect(apply).toHaveProperty('disabled', true);
    expect(
      await within(panel).findByText('Aplicando el lote: 1 de 3 filas.', {}, { timeout: 3000 }),
    ).toBeTruthy();
    const bar = within(panel).getByRole('progressbar', { name: 'Progreso de la aplicación' });
    expect(bar.getAttribute('value')).toBe('1');
    expect(bar.getAttribute('max')).toBe('3');

    const batchReads = () =>
      api.requests('GET', `/importaciones/${ID}`).filter((r) => r.path === `/importaciones/${ID}`)
        .length;
    const readsBefore = batchReads();
    polls.push(SUCCEEDED);
    expect(
      await screen.findByText(
        'Lote aplicado: 3 productos y 3 movimientos de stock inicial.',
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    expect(within(panel).queryByRole('progressbar')).toBeNull();
    // Al terminar se vuelve a leer el lote (y el historial).
    await waitFor(() => expect(batchReads()).toBeGreaterThan(readsBefore));
    expect(api.requests('POST', `/importaciones/${ID}/aplicar`)[0]!.body).toEqual({
      acceptBrands: ['Marca Nueva'],
      acceptCategories: [],
      acceptVehicles: ['Toyota Corolla 2008-2013'],
    });
    // Terminado, se deja de consultar.
    const asked = api.requests('GET', `/importaciones/${ID}/aplicacion`).length;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(api.requests('GET', `/importaciones/${ID}/aplicacion`)).toHaveLength(asked);
  });

  it('si la aplicación falla, muestra el motivo del trabajo y se puede volver a aplicar', async () => {
    setUp(IMPORTER, {
      'GET /importaciones': () => json([header]),
      [`GET /importaciones/${ID}`]: () =>
        json(batch({ acceptedLocations: ['A-1', 'B-2'], newBrands: [] })),
      [`POST /importaciones/${ID}/aplicar`]: () => json(job(), 202),
      [`GET /importaciones/${ID}/aplicacion`]: () =>
        json(
          job({
            status: 'FAILED',
            error: {
              code: 'IMPORT_APPLY_FAILED',
              message: 'No se pudo aplicar el lote: no se cargó nada. Vuelve a intentarlo.',
            },
            finishedAt: '2026-11-24T14:01:00.000Z',
          }),
        ),
    });
    await openScreen('/importacion', 'Importación');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver repuestos.xlsx' }));
    const panel = await screen.findByRole('article', { name: 'Lote repuestos.xlsx' });
    // El último intento ya había fallado: se informa al abrir el lote.
    expect(
      await within(panel).findByText(
        'No se pudo aplicar el lote: no se cargó nada. Vuelve a intentarlo.',
      ),
    ).toBeTruthy();
    const apply = within(panel).getByRole('button', { name: 'Aplicar lote' });
    expect(apply).toHaveProperty('disabled', false);
    fireEvent.click(apply);
    expect(await within(panel).findByText('Aplicando el lote: 0 de 3 filas.')).toBeTruthy();
    expect(
      await within(panel).findByText(
        'No se pudo aplicar el lote: no se cargó nada. Vuelve a intentarlo.',
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    expect(apply).toHaveProperty('disabled', false);
  });

  it('al abrir un lote que se está aplicando, se ve el progreso sin volver a pedirlo', async () => {
    const api = setUp(IMPORTER, {
      'GET /importaciones': () => json([header]),
      [`GET /importaciones/${ID}`]: () => json(batch({ acceptedLocations: ['A-1', 'B-2'] })),
      [`GET /importaciones/${ID}/aplicacion`]: () =>
        json(job({ status: 'RUNNING', totalRows: 50000, processedRows: 12000 })),
    });
    await openScreen('/importacion', 'Importación');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver repuestos.xlsx' }));
    const panel = await screen.findByRole('article', { name: 'Lote repuestos.xlsx' });
    expect(
      await within(panel).findByText('Aplicando el lote: 12.000 de 50.000 filas.'),
    ).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Aplicar lote' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(api.requests('POST', `/importaciones/${ID}/aplicar`)).toHaveLength(0);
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
    // Revertir corre en segundo plano (MW-21): el pedido responde 202 y se consulta el progreso.
    const polls = [
      revertJob({ status: 'RUNNING', processedRows: 1 }),
      revertJob({
        status: 'SUCCEEDED',
        processedRows: 3,
        summary: { cancelledMovements: 3, discontinuedProducts: 3 },
        finishedAt: '2026-11-24T14:01:00.000Z',
      }),
    ];
    const api = setUp([...ADMIN_PERMISSIONS, 'importacion.ejecutar', 'importacion.revertir'], {
      'GET /importaciones': () => json([applied]),
      [`POST /importaciones/${ID}/revertir`]: () => json(revertJob(), 202),
      [`GET /importaciones/${ID}/reversion`]: () =>
        json(polls.length > 1 ? polls.shift() : polls[0]),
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
    // Solo la lista: `requests` filtra por prefijo y contaría también las consultas de la reversión.
    const historyReads = () =>
      api.requests('GET', '/importaciones').filter((r) => r.path === '/importaciones').length;
    const listReads = historyReads();
    const submit = within(form).getByRole('button', { name: 'Revertir lote' });
    fireEvent.click(submit);
    expect(await within(form).findByText('Revirtiendo el lote: 0 de 3 movimientos.')).toBeTruthy();
    expect(submit).toHaveProperty('disabled', true);
    expect(
      await within(form).findByText(
        'Revirtiendo el lote: 1 de 3 movimientos.',
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    const bar = within(form).getByRole('progressbar', { name: 'Progreso de la reversión' });
    expect(bar.getAttribute('value')).toBe('1');
    expect(bar.getAttribute('max')).toBe('3');
    expect(
      await within(form).findByText(
        'Lote revertido: 3 movimientos anulados y 3 productos discontinuados.',
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    expect(within(form).queryByRole('progressbar')).toBeNull();
    // Al terminar se vuelve a leer el historial, y se deja de consultar.
    await waitFor(() => expect(historyReads()).toBeGreaterThan(listReads));
    expect(api.requests('POST', `/importaciones/${ID}/revertir`)[0]!.body).toEqual({
      reason: 'Sucursal equivocada',
    });
    const asked = api.requests('GET', `/importaciones/${ID}/reversion`).length;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(api.requests('GET', `/importaciones/${ID}/reversion`)).toHaveLength(asked);
  });

  it('si la reversión falla, muestra el motivo del trabajo y se puede volver a pedir', async () => {
    const applied = { ...header, status: 'APPLIED', appliedAt: '2026-11-23T15:00:00.000Z' };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const api = setUp([...ADMIN_PERMISSIONS, 'importacion.ejecutar', 'importacion.revertir'], {
      'GET /importaciones': () => json([applied]),
      [`POST /importaciones/${ID}/revertir`]: () => json(revertJob(), 202),
      [`GET /importaciones/${ID}/reversion`]: () =>
        json(
          revertJob({
            status: 'FAILED',
            error: {
              code: 'IMPORT_REVERT_FAILED',
              message: 'No se pudo revertir el lote: no se anuló nada. Vuelve a intentarlo.',
            },
            finishedAt: '2026-11-24T14:01:00.000Z',
          }),
        ),
    });
    await openScreen('/importacion', 'Importación');
    const form = await screen.findByRole('form', { name: 'Revertir un lote' });
    fireEvent.change(await within(form).findByLabelText('Lote que se revierte'), {
      target: { value: ID },
    });
    fireEvent.change(within(form).getByLabelText('Motivo de la reversión'), {
      target: { value: 'Sucursal equivocada' },
    });
    const submit = within(form).getByRole('button', { name: 'Revertir lote' });
    fireEvent.click(submit);
    expect(
      await within(form).findByText(
        'No se pudo revertir el lote: no se anuló nada. Vuelve a intentarlo.',
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    expect(within(form).queryByText(/Lote revertido/)).toBeNull();
    // Lo elegido queda, para volver a pedirlo.
    expect(within(form).getByLabelText<HTMLSelectElement>('Lote que se revierte').value).toBe(ID);
    expect(submit).toHaveProperty('disabled', false);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.requests('POST', `/importaciones/${ID}/revertir`)).toHaveLength(2),
    );
  });
});
