// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  SC1,
  stubApi,
  type Handler,
} from '../../testing/api-stub';
import { item, searchBody } from '../../testing/catalog-fixtures';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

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

const bujia = item({ name: 'Bujía iridio Kalmar' });
const filtro = item({ name: 'Filtro de aceite Ventrix', price: null });
const BUYER_WITHOUT_COST = ADMIN_PERMISSIONS.filter((p) => p !== 'producto.ver_costo');

const purchase = (withCost: boolean) => ({
  id: crypto.randomUUID(),
  status: 'CONFIRMED',
  items: [
    { lineNumber: 1, productId: bujia.id, quantity: '10', location: 'A-1' },
    { lineNumber: 2, productId: filtro.id, quantity: '20', location: 'F-9' },
  ].map((l, i) => (withCost ? { ...l, realUnitCost: ['1.0030', '1.0025'][i] } : l)),
});

const noWarnings: Handler = () => json({ marginWarnings: [] });
/** Solo los registros: la vista previa del margen también empieza con /compras. */
const registrations = (api: ReturnType<typeof stubApi>) =>
  api.requests('POST', '/compras').filter((r) => r.path === '/compras');

function setUp(permissions: string[], post: Handler, preview: Handler = noWarnings) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions)),
    'GET /catalog/search': ({ path }) =>
      json(searchBody(path.includes('filtro') ? [filtro] : [bujia])),
    'GET /stock/ubicaciones': () => json({ items: [{ code: 'A-1', products: 3 }] }),
    'POST /compras': post,
    'POST /compras/vista-margen': preview,
  });
}

/** «Registrar compra» y después «Sí, registrar» en la confirmación. */
async function register() {
  fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
  const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, registrar' }));
  return dialog;
}

async function add(text: string) {
  const box = await screen.findByRole('combobox', { name: 'Agregar repuesto a la compra' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByRole('listbox');
  fireEvent.keyDown(box, { key: 'Enter' });
}

const set = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('compra con costos adicionales', () => {
  it('vacía guía qué hacer; lo que falta se ve junto a «Registrar compra», sin bloquearlo', async () => {
    setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    expect(screen.getByText('La compra todavía no tiene repuestos.')).toBeTruthy();
    const missing = () =>
      within(screen.getByRole('list', { name: 'Falta completar' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(missing()).toEqual(['Al menos un repuesto']);

    await add('bujia');
    expect(screen.queryByText('La compra todavía no tiene repuestos.')).toBeNull();
    expect(missing()).toEqual(['Cantidad y costo unitario de Bujía iridio Kalmar']);
    fireEvent.click(screen.getByRole('button', { name: 'Agregar costo adicional' }));
    expect(missing()).toEqual([
      'Cantidad y costo unitario de Bujía iridio Kalmar',
      'Importe del costo adicional 1',
    ]);
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '40');
    set('Importe del costo adicional 1 (Bs)', '10');
    expect(screen.queryByRole('list', { name: 'Falta completar' })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Registrar compra' }).disabled,
    ).toBe(false);
  });

  it('con producto.ver_costo: vista previa del costo real y el costo real que guardó la API', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    expect(await screen.findByText(`La mercadería entra en ${SC1.name}.`)).toBeTruthy();
    await add('bujia');
    // Un producto sin precio aprobado también se compra.
    await add('filtro');
    set('Cantidad de Bujía iridio Kalmar', '10');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '1');
    // La ubicación se elige de la lista de la sucursal.
    expect(await screen.findAllByRole('option', { name: 'A-1 (3 productos)' })).toHaveLength(2);
    set('Ubicación de Bujía iridio Kalmar', 'A-1');
    set('Cantidad de Filtro de aceite Ventrix', '20');
    set('Costo unitario de Filtro de aceite Ventrix (Bs)', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Agregar costo adicional' }));
    set('Tipo del costo adicional 1', 'FREIGHT');
    // La coma vale como separador decimal; a la API viaja con punto.
    set('Importe del costo adicional 1 (Bs)', '0,10');
    set('Reparto del costo adicional 1', 'BY_VALUE');

    const table = screen.getByRole('table', { name: 'Líneas de la compra' });
    const header = within(table)
      .getAllByRole('columnheader')
      .map((c) => c.textContent);
    expect(header).toContain('Costo real por unidad');
    // Mismo prorrateo que la API: 0,10 entre valores 10 y 20 da 0,03 y 0,06, y el centavo que falta
    // va al mayor resto (la segunda): 0,07.
    expect(within(table).getByText('Bs 1,0030')).toBeTruthy();
    expect(within(table).getByText('Bs 1,0035')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    // Una compra no se anula: antes de enviarla, la pantalla pide confirmar.
    const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    expect(dialog.textContent).toContain(
      `Entran 30 unidades de 2 repuestos en ${SC1.name}, con su costo real. Una compra registrada no se puede anular.`,
    );
    expect(registrations(api)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, registrar' }));

    const done = await screen.findByRole('list', { name: 'Costo real por unidad' });
    expect(
      within(done)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(['Bujía iridio Kalmar: Bs 1,0030', 'Filtro de aceite Ventrix: Bs 1,0025']);
    expect(registrations(api)[0]!.body).toEqual({
      branchId: SC1.id,
      items: [
        { productId: bujia.id, quantity: '10', unitCost: '1', location: 'A-1' },
        { productId: filtro.id, quantity: '20', unitCost: '1' },
      ],
      extraCosts: [{ kind: 'FREIGHT', amount: '0.10', allocation: 'BY_VALUE' }],
    });
  });

  it('con compra.registrar_costo y sin producto.ver_costo ve el costo real de su compra (C-7)', async () => {
    setUp(BUYER_WITHOUT_COST, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Cantidad de Bujía iridio Kalmar', '10');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '1');
    const table = screen.getByRole('table', { name: 'Líneas de la compra' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((c) => c.textContent),
    ).toContain('Costo real por unidad');
    expect(within(table).getByText('Bs 1,0000')).toBeTruthy();

    await register();

    expect(await screen.findByRole('list', { name: 'Costo real por unidad' })).toBeTruthy();
  });

  it('con un dato incompleto la vista previa espera, y la API explica el rechazo', async () => {
    setUp(ADMIN_PERMISSIONS, () =>
      apiError(409, 'LOCATION_MISMATCH', 'La ubicación no coincide con la del producto.'),
    );
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Cantidad de Bujía iridio Kalmar', '2');
    expect(screen.getByText('Completa cantidad y costo')).toBeTruthy();
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '5');
    await register();
    expect(await screen.findByText('La ubicación no coincide con la del producto.')).toBeTruthy();
  });

  it('una ubicación nueva va con su código; costo 0 se marca en «Falta completar»', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Cantidad de Bujía iridio Kalmar', '2');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '0,00');
    expect(
      within(screen.getByRole('list', { name: 'Falta completar' })).getByRole('listitem')
        .textContent,
    ).toBe(
      'El costo unitario de Bujía iridio Kalmar tiene que ser mayor que 0: sin costo no se calcula el costo real ni el margen.',
    );
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '12,5');
    expect(screen.queryByRole('list', { name: 'Falta completar' })).toBeNull();

    set('Ubicación de Bujía iridio Kalmar', '__nueva__');
    set('Código de la ubicación nueva de Bujía iridio Kalmar', ' B-07-1 ');
    await register();
    await screen.findByRole('list', { name: 'Costo real por unidad' });
    expect(registrations(api)[0]!.body).toMatchObject({
      items: [{ productId: bujia.id, quantity: '2', unitCost: '12.5', location: 'B-07-1' }],
    });
  });

  it('«Cancelar» en la confirmación no envía la compra', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '3');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(registrations(api)).toHaveLength(0);
  });

  it('sin líneas no envía', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await screen.findByRole('combobox', { name: 'Agregar repuesto a la compra' });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    expect(await screen.findByText('Agrega al menos un repuesto.')).toBeTruthy();
    expect(registrations(api)).toHaveLength(0);
  });

  it('sin compra.confirmar la pantalla no se ofrece', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_PERMISSIONS.filter((p) => p !== 'compra.confirmar'))),
    });
    await openScreen('/compra', 'Compra');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
  });
});

describe('compra: líneas, adicionales y confirmación (OLEADA 5)', () => {
  it('quitar una línea deja la otra; la confirmación cuenta unidades y repuestos', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    await add('filtro');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '3');
    set('Costo unitario de Filtro de aceite Ventrix (Bs)', '4');
    set('Cantidad de Bujía iridio Kalmar', '2');
    set('Cantidad de Filtro de aceite Ventrix', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    expect(dialog.textContent).toContain('Entran 7 unidades de 2 repuestos');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Bujía iridio Kalmar' }));
    expect(screen.queryByLabelText('Cantidad de Bujía iridio Kalmar')).toBeNull();
    expect(screen.getByLabelText('Cantidad de Filtro de aceite Ventrix')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    const again = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    expect(again.textContent).toContain('Entran 5 unidades de 1 repuesto');
    expect(registrations(api)).toHaveLength(0);
  });

  it('agregar y quitar costos adicionales: solo se quita el elegido', async () => {
    setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    const addExtra = screen.getByRole('button', { name: 'Agregar costo adicional' });
    fireEvent.click(addExtra);
    fireEvent.click(addExtra);
    fireEvent.click(addExtra);
    expect(screen.getAllByRole('button', { name: /^Quitar el costo adicional/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Quitar el costo adicional 2' }));
    const left = screen.getAllByRole('button', { name: /^Quitar el costo adicional/ });
    expect(left.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Quitar el costo adicional 1',
      'Quitar el costo adicional 2',
    ]);
  });

  it('doble clic en «Sí, registrar»: una sola compra', async () => {
    let release: () => void = () => undefined;
    const api = setUp(ADMIN_PERMISSIONS, async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return json(purchase(true), 201);
    });
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '3');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    const yes = within(dialog).getByRole('button', { name: 'Sí, registrar' });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(registrations(api)).toHaveLength(1));
    release();
    await screen.findByRole('list', { name: 'Costo real por unidad' });
    expect(registrations(api)).toHaveLength(1);
  });
});

describe('compra: estados de pantalla (OLEADA 5b)', () => {
  const buttonBusy = (button: HTMLElement) =>
    button.hasAttribute('disabled') || button.getAttribute('aria-busy') === 'true';

  it('vacía: sin tabla de líneas ni diálogo abierto, y el proveedor admite hasta 200 caracteres', async () => {
    setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await screen.findByRole('combobox', { name: 'Agregar repuesto a la compra' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('table', { name: 'Líneas de la compra' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Proveedor (opcional)').maxLength).toBe(200);
  });

  it('una cantidad vacía cuenta como cero unidades en la confirmación', async () => {
    setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '3');
    set('Cantidad de Bujía iridio Kalmar', '');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    expect(dialog.textContent).toContain('Entran 0 unidades de 1 repuesto');
  });

  it('al registrarse la compra se cierra la confirmación y el botón queda libre para la siguiente', async () => {
    const api = setUp(ADMIN_PERMISSIONS, () => json(purchase(true), 201));
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '3');
    await register();
    await screen.findByRole('list', { name: 'Costo real por unidad' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(buttonBusy(screen.getByRole('button', { name: 'Registrar compra' }))).toBe(false);
    expect(registrations(api)).toHaveLength(1);
  });

  it('si la API rechaza la compra, lo dice, cierra la confirmación y deja reintentar', async () => {
    let calls = 0;
    const api = setUp(ADMIN_PERMISSIONS, () => {
      calls += 1;
      return calls === 1
        ? apiError(409, 'LOCATION_MISMATCH', 'La ubicación no coincide con la del producto.')
        : json(purchase(true), 201);
    });
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '3');
    await register();
    expect(await screen.findByText('La ubicación no coincide con la del producto.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(buttonBusy(screen.getByRole('button', { name: 'Registrar compra' }))).toBe(false);
    await register();
    await screen.findByRole('list', { name: 'Costo real por unidad' });
    expect(registrations(api)).toHaveLength(2);
  });
});

describe('compra: aviso de margen', () => {
  const warning = () => ({
    productId: bujia.id,
    price: '156.2500',
    margin: '0.1360',
    minMargin: '0.2000',
    level: 'GLOBAL',
  });
  const LINE =
    'Bujía iridio Kalmar: con el precio de Bs 156,25 el margen queda en 13,6 % (mínimo global: 20 %).';
  const warned: Handler = () => json({ marginWarnings: [warning()] });

  async function fill(permissions: string[], post: Handler, preview?: Handler) {
    const api = setUp(permissions, post, preview);
    await openScreen('/compra', 'Compra');
    await add('bujia');
    set('Costo unitario de Bujía iridio Kalmar (Bs)', '120');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar compra' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Registrar la compra?' });
    return { api, dialog };
  }
  const yes = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, registrar' }));

  it('lo muestra antes de confirmar y después de registrar, sin bloquear', async () => {
    const { api, dialog } = await fill(
      ADMIN_PERMISSIONS,
      () => json({ ...purchase(true), ...{ marginWarnings: [warning()] } }, 201),
      warned,
    );
    expect(await within(dialog).findByText(LINE)).toBeTruthy();
    expect(dialog.textContent).toContain(
      'Con esta compra el precio vigente quedaría bajo el margen mínimo:',
    );
    const asked = api.requests('POST', '/compras/vista-margen');
    yes(dialog);
    const result = (await screen.findByText('Compra registrada.')).parentElement!;
    expect(within(result).getByRole('alert').textContent).toContain(
      'El precio vigente quedó bajo el margen mínimo:',
    );
    expect(within(result).getByText(LINE)).toBeTruthy();
    // La vista previa pregunta por la misma compra que después se registra.
    expect(asked).toHaveLength(1);
    expect(asked[0]!.body).toEqual(registrations(api)[0]!.body);
  });

  it('sin avisos no muestra nada', async () => {
    const { dialog } = await fill(ADMIN_PERMISSIONS, () =>
      json({ ...purchase(true), marginWarnings: [] }, 201),
    );
    yes(dialog);
    const result = (await screen.findByText('Compra registrada.')).parentElement!;
    expect(within(result).queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/margen/i)).toBeNull();
  });

  it('sin margen.ver no lo pide ni lo menciona', async () => {
    const { api, dialog } = await fill(
      ADMIN_PERMISSIONS.filter((p) => p !== 'margen.ver'),
      () => json(purchase(true), 201),
      warned,
    );
    yes(dialog);
    const result = (await screen.findByText('Compra registrada.')).parentElement!;
    expect(within(result).queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/margen/i)).toBeNull();
    expect(api.requests('POST', '/compras/vista-margen')).toHaveLength(0);
  });

  it('si no se pudo revisar, lo dice y la compra se registra igual', async () => {
    const { api, dialog } = await fill(
      ADMIN_PERMISSIONS,
      () => json(purchase(true), 201),
      () => apiError(500, 'INTERNAL'),
    );
    expect(
      await within(dialog).findByText('No se pudo revisar el margen antes de registrar.'),
    ).toBeTruthy();
    yes(dialog);
    expect(
      await screen.findByText(
        'No se pudo revisar el margen: revisa en Productos los precios de lo que compraste.',
      ),
    ).toBeTruthy();
    expect(registrations(api)).toHaveLength(1);
  });
});
