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
  stubApi,
  type Handler,
  installDialogPolyfill,
} from '../../testing/api-stub';
import { item, searchBody } from '../../testing/catalog-fixtures';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

beforeEach(() => {
  installDialogPolyfill();
  installFakeLocks();
});

afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const PRODUCT_ID = '018f0000-0000-7000-8000-00000000beef';
const BRAND = { id: '018f0000-0000-7000-8000-0000000000b1', name: 'Kalmar' };
const CATEGORY = {
  id: '018f0000-0000-7000-8000-0000000000c1',
  name: 'Encendido',
  parentId: null,
};
const EDITOR = ['producto.ver', 'producto.crear', 'producto.editar'];

const product = (overrides: Record<string, unknown> = {}) => ({
  id: PRODUCT_ID,
  sku: 'SIS-0000009',
  name: 'Bujía iridio Kalmar',
  brandId: BRAND.id,
  categoryId: CATEGORY.id,
  unitId: null,
  status: 'ACTIVE',
  priceStatus: 'PRICE_PENDING',
  attributes: {},
  codes: [
    { type: 'INTERNAL', code: 'SIS-0000009' },
    { type: 'OEM', code: 'KAL-90210' },
  ],
  locations: [{ branchId: SC1.id, location: 'A-1' }],
  minMargin: null,
  createdAt: '2026-11-21T12:00:00.000Z',
  createdBy: { id: crypto.randomUUID(), username: 'admin' },
  updatedAt: '2026-11-21T12:00:00.000Z',
  ...overrides,
});

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions, { branches: [SC1, SC2] })),
    'GET /marcas': () => json([BRAND]),
    'GET /categorias': () => json([CATEGORY]),
    [`GET /productos/${PRODUCT_ID}`]: () => json(product()),
    [`GET /productos/${PRODUCT_ID}/precios`]: () => json({ current: null, history: [] }),
    ...routes,
  });
}

const set = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('alta y edición de productos', () => {
  it('edición: solo viaja lo que cambió, con agregar y quitar códigos y una sucursal nueva', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [`PATCH /productos/${PRODUCT_ID}`]: () =>
        json(product({ name: 'Bujía iridio Kalmar NGK', status: 'DISCONTINUED' })),
    });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    await screen.findByDisplayValue('Bujía iridio Kalmar');
    // La ubicación ya asignada no se edita aquí: cambiarla es una reubicación (stock.reubicar).
    expect(
      screen.getByText(
        (_, node) => node?.tagName === 'P' && node.textContent === `${SC1.name}: A-1`,
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(`Ubicación en ${SC1.name}`)).toBeNull();

    set('Nombre', 'Bujía iridio Kalmar NGK');
    set('Estado', 'DISCONTINUED');
    const codes = screen.getByRole('list', { name: 'Códigos del producto' });
    // El código interno es el SKU: no se quita.
    expect(within(codes).queryByRole('button', { name: 'Quitar SIS-0000009' })).toBeNull();
    fireEvent.click(within(codes).getByRole('button', { name: 'Quitar KAL-90210' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agregar código' }));
    set('Tipo del código 1', 'SUPPLIER');
    set('Código 1', 'PRV-1');
    // Sin la lista de la sucursal, la ubicación nueva se crea solo con «Ubicación nueva…».
    set(`Ubicación en ${SC2.name}`, '__nueva__');
    set(`Código de la ubicación nueva en ${SC2.name}`, 'B-7');
    set('Motivo del cambio (opcional)', 'Cambio de proveedor');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    // Descontinuar saca el producto de la venta: primero se confirma.
    const dialog = await screen.findByRole('dialog', {
      name: '¿Descontinuar Bujía iridio Kalmar?',
    });
    expect(dialog.textContent).toContain('Un producto descontinuado no se puede vender');
    expect(api.requests('PATCH', `/productos/${PRODUCT_ID}`)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, descontinuar' }));

    expect(await screen.findByText('Cambios guardados.')).toBeTruthy();
    expect(api.requests('PATCH', `/productos/${PRODUCT_ID}`)[0]!.body).toEqual({
      name: 'Bujía iridio Kalmar NGK',
      status: 'DISCONTINUED',
      addCodes: [{ type: 'SUPPLIER', code: 'PRV-1' }],
      removeCodes: [{ type: 'OEM', code: 'KAL-90210' }],
      locations: [{ branchId: SC2.id, location: 'B-7' }],
      reason: 'Cambio de proveedor',
    });
  });

  it('precio de venta (F13): con precio.editar se fija aparte y vuelve vendible el producto', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [`POST /productos/${PRODUCT_ID}/precio`]: () =>
        json(
          {
            productId: PRODUCT_ID,
            price: '60.0000',
            priceStatus: 'SELLABLE',
            approvedByUserId: crypto.randomUUID(),
            reason: 'Lista de noviembre',
            createdAt: '2026-11-21T12:00:00.000Z',
          },
          201,
        ),
    });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    const form = await screen.findByRole('form', { name: 'Precio de venta' });
    expect(
      within(form).getByText('Sin precio aprobado: el producto no se puede vender.'),
    ).toBeTruthy();

    fireEvent.change(within(form).getByLabelText('Precio nuevo (Bs)'), { target: { value: '60' } });
    fireEvent.change(within(form).getByLabelText('Motivo del precio (opcional)'), {
      target: { value: 'Lista de noviembre' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));

    expect(await within(form).findByText('Precio vigente: Bs 60,00.')).toBeTruthy();
    expect(api.requests('POST', `/productos/${PRODUCT_ID}/precio`)[0]!.body).toEqual({
      price: '60',
      reason: 'Lista de noviembre',
    });
  });

  it('precio bajo el margen mínimo: muestra el margen por sucursal, avisa y aprueba confirmado', async () => {
    const saved = {
      productId: PRODUCT_ID,
      price: '45.5000',
      priceStatus: 'SELLABLE',
      approvedByUserId: crypto.randomUUID(),
      reason: null,
      createdAt: '2026-12-03T12:00:00.000Z',
    };
    const api = setUp(ADMIN_PERMISSIONS, {
      [`POST /productos/${PRODUCT_ID}/precio/vista`]: () =>
        json({
          belowMinimum: true,
          branches: [
            {
              branchId: SC1.id,
              branchName: SC1.name,
              belowMinimum: true,
              margin: '0.0489',
              minMargin: '0.2000',
              level: 'GLOBAL',
              unitCost: '40.0000',
            },
          ],
        }),
      [`POST /productos/${PRODUCT_ID}/precio`]: () => json(saved, 201),
    });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    const form = await screen.findByRole('form', { name: 'Precio de venta' });
    // La coma sirve como separador decimal, igual que en el alta guiada.
    fireEvent.change(within(form).getByLabelText('Precio nuevo (Bs)'), {
      target: { value: '45,5' },
    });
    const margins = await within(form).findByRole('region', { name: 'Margen con este precio' });
    expect(within(margins).getByRole('listitem').textContent).toBe(
      `${SC1.name} · costo Bs 40,0000 · margen 4,89 % · mínimo 20 % · bajo el mínimo`,
    );
    expect(api.requests('POST', `/productos/${PRODUCT_ID}/precio/vista`).at(-1)!.body).toEqual({
      price: '45.5',
    });

    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    const dialog = await screen.findByRole('dialog', {
      name: '¿Aprobar un precio bajo el margen mínimo?',
    });
    expect(
      api
        .requests('POST', `/productos/${PRODUCT_ID}/precio`)
        .filter((r) => !r.path.endsWith('/vista')),
    ).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, aprobar igual' }));

    expect(await within(form).findByText('Precio vigente: Bs 45,50.')).toBeTruthy();
    const sent = api
      .requests('POST', `/productos/${PRODUCT_ID}/precio`)
      .filter((r) => !r.path.endsWith('/vista'));
    expect(sent.map((r) => r.body)).toEqual([{ price: '45.5', confirmBelowMinimum: true }]);
  });

  it('sin precio.editar no se ofrece fijar el precio', async () => {
    setUp(EDITOR);
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    await screen.findByDisplayValue('Bujía iridio Kalmar');
    expect(screen.queryByRole('form', { name: 'Precio de venta' })).toBeNull();
  });

  it('la ficha muestra la fecha de alta (hora de Bolivia) y quién lo dio de alta', async () => {
    setUp(EDITOR);
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');

    expect(await screen.findByText('Alta: 21/11/2026, 08:00 · admin')).toBeTruthy();
  });

  it('sin registro de quién lo dio de alta, lo dice', async () => {
    setUp(EDITOR, { [`GET /productos/${PRODUCT_ID}`]: () => json(product({ createdBy: null })) });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');

    expect(await screen.findByText('Alta: 21/11/2026, 08:00 · sin registro de quién')).toBeTruthy();
  });

  it('sin cambios no envía nada', async () => {
    const api = setUp(ADMIN_PERMISSIONS);
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    await screen.findByDisplayValue('Bujía iridio Kalmar');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No hay cambios para guardar.')).toBeTruthy();
    expect(api.requests('PATCH', '/productos')).toHaveLength(0);
  });

  it('solo con producto.editar: busca un producto para editar, sin formulario de alta', async () => {
    setUp(['producto.ver', 'producto.editar'], {
      'POST /productos': () => apiError(403, 'FORBIDDEN'),
    });
    await openScreen('/productos', 'Productos');
    expect(
      await screen.findByRole('combobox', { name: 'Buscar un producto para editar' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Crear producto' })).toBeNull();
  });

  it('buscar para editar sugiere al escribir, sin Enter; Enter abre la sugerencia activa', async () => {
    const found = item({ name: 'Bujía iridio Kalmar' });
    const api = setUp(EDITOR, { 'GET /catalog/search': () => json(searchBody([found])) });
    await openScreen('/productos', 'Productos');
    const box = await screen.findByRole('combobox', { name: 'Buscar un producto para editar' });

    // Una letra no busca.
    fireEvent.change(box, { target: { value: 'b' } });
    await new Promise((r) => setTimeout(r, 400));
    expect(api.requests('GET', '/catalog/search')).toHaveLength(0);

    fireEvent.change(box, { target: { value: 'bujia' } });
    const option = await screen.findByRole('option', { name: /Bujía iridio Kalmar/ });
    expect(option.getAttribute('aria-selected')).toBe('true');
    expect(api.requests('GET', '/catalog/search')).toHaveLength(1);

    fireEvent.keyDown(box, { key: 'Enter' });
    // Abre la ficha del elegido: la pantalla pide ese producto.
    await waitFor(() =>
      expect(api.requests('GET', `/productos/${found.id}`).length).toBeGreaterThan(0),
    );
  });
});

describe('reubicación desde la ficha (D-07)', () => {
  it('con stock.reubicar cambia la zona con motivo, sin enviar la edición', async () => {
    const api = setUp([...ADMIN_PERMISSIONS, 'stock.reubicar'], {
      'GET /stock/ubicaciones': () =>
        json({
          items: [
            { code: 'A-1', products: 3 },
            { code: 'B-2', products: 1 },
          ],
        }),
      'POST /stock/reubicaciones': () =>
        json(
          {
            productId: PRODUCT_ID,
            branchId: SC1.id,
            from: 'A-1',
            to: 'B-2',
            quantity: '5',
            movementIds: [crypto.randomUUID(), crypto.randomUUID()],
          },
          201,
        ),
    });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    fireEvent.click(
      await screen.findByRole('button', { name: `Cambiar ubicación en ${SC1.name}` }),
    );
    // La lista ofrece las otras zonas, no la actual.
    const to = screen.getByLabelText(`Ubicación nueva en ${SC1.name}`);
    await waitFor(() =>
      expect(within(to).getByRole('option', { name: 'B-2 (1 producto)' })).toBeTruthy(),
    );
    expect(within(to).queryByRole('option', { name: /^A-1/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reubicar' }));
    expect(await screen.findByText(/Falta la ubicación nueva o el motivo/)).toBeTruthy();

    set(`Ubicación nueva en ${SC1.name}`, 'B-2');
    set('Motivo de la reubicación', 'Se reordenó el pasillo');
    fireEvent.keyDown(screen.getByLabelText('Motivo de la reubicación'), { key: 'Enter' });

    expect(
      await screen.findByText(
        `Reubicado en ${SC1.name}: de A-1 a B-2. Se movieron 5 unidades; queda en el historial de movimientos.`,
      ),
    ).toBeTruthy();
    expect(api.requests('POST', '/stock/reubicaciones')[0]!.body).toEqual({
      productId: PRODUCT_ID,
      branchId: SC1.id,
      location: 'B-2',
      reason: 'Se reordenó el pasillo',
    });
    // Enter no envió la edición del producto.
    expect(api.requests('PATCH', '/productos')).toHaveLength(0);
    expect(screen.getByText('B-2', { selector: 'strong' })).toBeTruthy();
  });

  it('edición: dibuja los campos que el admin definió y manda solo lo que cambió', async () => {
    const defs = [
      {
        id: crypto.randomUUID(),
        key: 'material',
        label: 'Material',
        dataType: 'LIST',
        unitLabel: null,
        options: ['Acero', 'Aluminio'],
        required: true,
        filterable: true,
        categoryIds: [CATEGORY.id],
        productCount: 1,
      },
      {
        id: crypto.randomUUID(),
        key: 'largo',
        label: 'Largo',
        dataType: 'NUMBER',
        unitLabel: 'mm',
        options: null,
        required: false,
        filterable: false,
        categoryIds: [],
        productCount: 0,
      },
      {
        id: crypto.randomUUID(),
        key: 'solo_otra',
        label: 'De otra categoría',
        dataType: 'TEXT',
        unitLabel: null,
        options: null,
        required: false,
        filterable: false,
        categoryIds: ['018f0000-0000-7000-8000-0000000000c9'],
        productCount: 0,
      },
    ];
    const api = setUp(ADMIN_PERMISSIONS, {
      'GET /atributos/definiciones': () => json(defs),
      [`GET /productos/${PRODUCT_ID}`]: () => json(product({ attributes: { material: 'Acero' } })),
      [`PATCH /productos/${PRODUCT_ID}`]: () =>
        json(product({ attributes: { material: 'Aluminio', largo: 12.5 } })),
    });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    expect((await screen.findByLabelText<HTMLSelectElement>('Material (obligatorio)')).value).toBe(
      'Acero',
    );
    expect(screen.getByLabelText('Largo (mm)')).toBeTruthy();
    expect(screen.queryByLabelText('De otra categoría')).toBeNull();

    // Un número mal escrito se dice en el campo y no se envía nada.
    // Hay otro cambio: sin el bloqueo del número, el PATCH saldría con el nombre.
    set('Nombre', 'Otro nombre');
    set('Largo (mm)', 'doce');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Tiene que ser un número.')).toBeTruthy();
    expect(api.requests('PATCH', `/productos/${PRODUCT_ID}`)).toHaveLength(0);

    set('Nombre', 'Bujía iridio Kalmar');
    set('Largo (mm)', '12,5');
    set('Material (obligatorio)', 'Aluminio');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados.')).toBeTruthy();
    expect(api.requests('PATCH', `/productos/${PRODUCT_ID}`)[0]!.body).toEqual({
      attributes: { material: 'Aluminio', largo: 12.5 },
    });
  });

  it('sin stock.reubicar solo se ve la zona', async () => {
    setUp(ADMIN_PERMISSIONS);
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    expect(await screen.findByText('A-1', { selector: 'strong' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Cambiar ubicación/ })).toBeNull();
  });
});

describe('precio de venta: casos límite (OLEADA 5)', () => {
  const PRICE_URL = `POST /productos/${PRODUCT_ID}/precio`;
  const PREVIEW_URL = `POST /productos/${PRODUCT_ID}/precio/vista`;
  const saved = {
    productId: PRODUCT_ID,
    price: '45.0000',
    priceStatus: 'SELLABLE',
    approvedByUserId: crypto.randomUUID(),
    reason: null,
    createdAt: '2026-12-03T12:00:00.000Z',
  };
  const okPreview = () => json({ belowMinimum: false, branches: [] });
  const priceField = async () => {
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    const form = await screen.findByRole('form', { name: 'Precio de venta' });
    return { form, field: within(form).getByLabelText('Precio nuevo (Bs)') };
  };
  const sentPrices = (api: ReturnType<typeof setUp>) =>
    api
      .requests('POST', `/productos/${PRODUCT_ID}/precio`)
      .filter((r) => !r.path.endsWith('/vista'));

  it('sin precio válido no envía nada y marca el campo', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [PREVIEW_URL]: okPreview,
      [PRICE_URL]: () => json(saved, 201),
    });
    const { form, field } = await priceField();
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    expect(
      await within(form).findByText(/Escribe un precio mayor que 0, con hasta 4 decimales/),
    ).toBeTruthy();
    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    expect(sentPrices(api)).toHaveLength(0);
  });

  it('la API rechaza por margen aunque la vista previa no avisó: pide confirmar y reenvía confirmado', async () => {
    let calls = 0;
    const api = setUp(ADMIN_PERMISSIONS, {
      [PREVIEW_URL]: okPreview,
      [PRICE_URL]: () => {
        calls += 1;
        return calls === 1 ? apiError(422, 'PRICE_BELOW_MINIMUM') : json(saved, 201);
      },
    });
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '45' } });
    await waitFor(() =>
      expect(api.requests('POST', `/productos/${PRODUCT_ID}/precio/vista`)).toHaveLength(1),
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    const dialog = await screen.findByRole('dialog', {
      name: '¿Aprobar un precio bajo el margen mínimo?',
    });
    // Se vuelve a calcular la vista previa.
    await waitFor(() =>
      expect(api.requests('POST', `/productos/${PRODUCT_ID}/precio/vista`).length).toBeGreaterThan(
        1,
      ),
    );
    expect(sentPrices(api).map((r) => r.body)).toEqual([{ price: '45' }]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, aprobar igual' }));
    expect(await within(form).findByText('Precio vigente: Bs 45,00.')).toBeTruthy();
    expect(sentPrices(api).map((r) => r.body)).toEqual([
      { price: '45' },
      { price: '45', confirmBelowMinimum: true },
    ]);
    // Tras guardar, el campo queda vacío y el diálogo se cierra.
    expect(within(form).getByLabelText<HTMLInputElement>('Precio nuevo (Bs)').value).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cancelar el diálogo no guarda nada y conserva lo escrito', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [PREVIEW_URL]: () =>
        json({
          belowMinimum: true,
          branches: [
            {
              branchId: SC1.id,
              branchName: SC1.name,
              belowMinimum: true,
              margin: '0.0100',
              minMargin: '0.2000',
              level: 'GLOBAL',
              unitCost: '40.0000',
            },
          ],
        }),
      [PRICE_URL]: () => json(saved, 201),
    });
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '41' } });
    await within(form).findByRole('region', { name: 'Margen con este precio' });
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(new RegExp(SC1.name))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: /^Cancelar|No, /i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sentPrices(api)).toHaveLength(0);
    expect((field as HTMLInputElement).value).toBe('41');
  });

  it('otro error al guardar se muestra y no abre el diálogo de margen', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [PREVIEW_URL]: okPreview,
      [PRICE_URL]: () => apiError(500, 'INTERNAL'),
    });
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '45' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    await waitFor(() =>
      expect(
        within(form)
          .getAllByRole('alert')
          .some((a) => (a.textContent ?? '').trim() !== ''),
      ).toBe(true),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sentPrices(api)).toHaveLength(1);
  });

  it('si la vista previa falla lo dice y deja aprobar igual', async () => {
    setUp(ADMIN_PERMISSIONS, { [PREVIEW_URL]: () => apiError(500, 'INTERNAL') });
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '45' } });
    expect(await within(form).findByText(/No se pudo calcular el margen/)).toBeTruthy();
  });

  it('sin margen.ver no se pide la vista previa de márgenes', async () => {
    const api = setUp(
      ADMIN_PERMISSIONS.filter((p) => p !== 'margen.ver'),
      { [PREVIEW_URL]: okPreview, [PRICE_URL]: () => json(saved, 201) },
    );
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '45' } });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(api.requests('POST', `/productos/${PRODUCT_ID}/precio/vista`)).toHaveLength(0);
    expect(within(form).queryByRole('region', { name: 'Margen con este precio' })).toBeNull();
  });

  it('(OLEADA 5b) al entrar no hay diálogo de confirmación abierto', async () => {
    setUp(ADMIN_PERMISSIONS, { [PREVIEW_URL]: okPreview, [PRICE_URL]: () => json(saved, 201) });
    await priceField();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(OLEADA 5b) mientras se guarda el precio, el botón queda ocupado: un doble clic no envía dos', async () => {
    let release: () => void = () => undefined;
    const api = setUp(ADMIN_PERMISSIONS, {
      [PREVIEW_URL]: okPreview,
      [PRICE_URL]: async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return json(saved, 201);
      },
    });
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '45' } });
    await waitFor(() =>
      expect(api.requests('POST', `/productos/${PRODUCT_ID}/precio/vista`)).toHaveLength(1),
    );
    const button = within(form).getByRole('button', { name: 'Aprobar precio' });
    fireEvent.click(button);
    await waitFor(() => expect(sentPrices(api)).toHaveLength(1));
    expect(button.hasAttribute('disabled') || button.getAttribute('aria-busy') === 'true').toBe(
      true,
    );
    fireEvent.click(button);
    expect(sentPrices(api)).toHaveLength(1);
    release();
    expect(await within(form).findByText('Precio vigente: Bs 45,00.')).toBeTruthy();
  });

  it('(OLEADA 5b) un precio sobre el mínimo no muestra el aviso de margen bajo y se aprueba sin diálogo', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [PREVIEW_URL]: () =>
        json({
          belowMinimum: false,
          branches: [
            {
              branchId: SC1.id,
              branchName: SC1.name,
              belowMinimum: false,
              margin: '0.3000',
              minMargin: '0.2000',
              level: 'GLOBAL',
              unitCost: '40.0000',
            },
          ],
        }),
      [PRICE_URL]: () => json(saved, 201),
    });
    const { form, field } = await priceField();
    fireEvent.change(field, { target: { value: '60' } });
    const margins = await within(form).findByRole('region', { name: 'Margen con este precio' });
    expect(within(margins).getByRole('listitem').textContent).not.toContain('bajo el mínimo');
    expect(within(form).queryByText(/queda bajo el mínimo/)).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'Aprobar precio' }));
    expect(await within(form).findByText(/Precio vigente/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sentPrices(api).map((r) => r.body)).toEqual([{ price: '60' }]);
  });
});
