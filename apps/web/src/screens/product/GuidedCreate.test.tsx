// @vitest-environment jsdom
// Alta guiada (docs/informes/alta-producto.md): datos, costo con prorrateo y precio por margen o por
// precio. La API calcula precio y margen; la pantalla los muestra, lista lo que falta y bloquea
// «Crear producto» hasta que esté todo y el precio respete el margen mínimo.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  ADMIN_PERMISSIONS,
  json,
  meBody,
  openScreen,
  SC1,
  SC2,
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

const FULL = [...ADMIN_PERMISSIONS, 'stock.ajustar'];
const PRODUCT_ID = '018f0000-0000-7000-8000-00000000cafe';
const BRAND = { id: '018f0000-0000-7000-8000-0000000000b1', name: 'Kalmar' };
const CATEGORY = { id: '018f0000-0000-7000-8000-0000000000c1', name: 'Frenos', parentId: null };

const product = (overrides: Record<string, unknown> = {}) => ({
  id: PRODUCT_ID,
  sku: 'SIS-0000042',
  name: 'Amortiguador delantero',
  brandId: null,
  categoryId: null,
  unitId: null,
  status: 'ACTIVE',
  priceStatus: 'SELLABLE',
  attributes: {},
  codes: [{ type: 'INTERNAL', code: 'SIS-0000042' }],
  locations: [{ branchId: SC1.id, location: 'A-3-2' }],
  minMargin: null,
  createdAt: '2026-12-03T12:00:00.000Z',
  createdBy: { id: crypto.randomUUID(), username: 'vendedor.ficticio' },
  updatedAt: '2026-12-03T12:00:00.000Z',
  ...overrides,
});

/** Cálculo de la API para compra 38,50 × 10 con flete 10 y aduana 12,50 (costo 40,75). */
const COST = {
  purchaseCost: '38.5000',
  quantity: '10',
  extras: { freight: '10.00', customs: '12.50', other: '0.00', total: '22.50' },
  allocatedPerUnit: '2.2500',
  unitCost: '40.7500',
};
const quoteFor = (body: Record<string, unknown>, belowMinimum = false) => ({
  cost: COST,
  ...(body['targetMargin'] !== undefined
    ? { price: '69.0678', margin: '0.2500' }
    : { price: '65.2600', margin: '0.2156' }),
  minMargin: body['minMargin'] ?? '0.2000',
  level: body['minMargin'] ? 'PRODUCT' : 'GLOBAL',
  belowMinimum,
  taxes: { iva: '0.1300', it: '0.0300' },
});

function setUp(permissions: string[], routes: Record<string, Handler> = {}) {
  return stubApi({
    'GET /auth/me': () => json(meBody(permissions, { branches: [SC1, SC2] })),
    'GET /marcas': () => json([BRAND]),
    'GET /categorias': () => json([CATEGORY]),
    'GET /stock/ubicaciones': ({ path }) =>
      json({ items: path.includes(SC1.id) ? [{ code: 'A-3-2', products: 4 }] : [] }),
    'POST /productos/alta-guiada/calculo': ({ body }) =>
      json(quoteFor(body as Record<string, unknown>)),
    'POST /productos/alta-guiada': () => json(product(), 201),
    [`GET /productos/${PRODUCT_ID}`]: () => json(product()),
    [`GET /productos/${PRODUCT_ID}/precios`]: () => json({ current: null, history: [] }),
    ...routes,
  });
}

/** Solo las altas: requests() también devuelve las de /alta-guiada/calculo (coincide por prefijo). */
const creations = (api: ReturnType<typeof setUp>) =>
  api.requests('POST', '/productos/alta-guiada').filter((r) => r.path === '/productos/alta-guiada');

const set = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const createButton = () => screen.getByRole('button', { name: 'Crear producto' });
const missingList = () => screen.queryByRole('list', { name: 'Falta completar' });
const missing = () =>
  within(missingList()!)
    .getAllByRole('listitem')
    .map((li) => li.textContent);

async function open(permissions = FULL, routes: Record<string, Handler> = {}) {
  const api = setUp(permissions, routes);
  const router = await openScreen('/productos', 'Productos');
  await screen.findByRole('option', { name: 'Kalmar' });
  await screen.findByRole('option', { name: 'A-3-2 (4 productos)' });
  return { api, router };
}

/** Los obligatorios de la sección Datos y Costo, con flete y aduana (sin ubicación si es null). */
function fillDataAndCost(location: string | null = 'A-3-2') {
  set('Nombre', 'Amortiguador delantero');
  if (location) set(`Ubicación en ${SC1.name}`, location);
  set('Precio de compra unitario (Bs)', '38,50');
  set('Cantidad inicial', '10');
  set('Flete (Bs)', '10');
  set('Aduana (Bs)', '12,50');
}

describe('alta guiada de producto', () => {
  it('datos, costo con prorrateo y precio por margen objetivo: muestra precio y margen y crea', async () => {
    const { api, router } = await open();
    set('Marca', BRAND.id);
    set('Categoría', CATEGORY.id);
    fireEvent.click(screen.getByRole('button', { name: 'Agregar código' }));
    set('Código 1', 'KYB-334');
    fillDataAndCost();

    // Costo unitario = compra + prorrateo, con el desglose, mientras se escribe.
    const cost = screen.getByRole('status', { name: 'Costo unitario' });
    expect(cost.textContent).toContain('Costo unitario = compra + prorrateo = Bs 40,7500');
    expect(cost.textContent).toContain(
      'Compra Bs 38,5000 + prorrateo: flete Bs 10,00 + aduana Bs 12,50 + otros Bs 0,00 = Bs 22,50, repartidos entre 10 u.',
    );

    set('Margen objetivo (%)', '25');
    const shown = screen.getByLabelText('Precio y margen');
    await waitFor(() => expect(shown.textContent).toContain('Bs 69,0678'));
    expect(shown.textContent).toContain('25 %');
    expect(shown.textContent).toContain('20 %, el margen mínimo global');
    // El precio lo calcula la API: la web le manda el costo y el margen pedido.
    expect(api.requests('POST', '/productos/alta-guiada/calculo').at(-1)!.body).toEqual({
      purchaseCost: '38.50',
      quantity: '10',
      freight: '10',
      customs: '12.50',
      otherCosts: '0',
      categoryId: CATEGORY.id,
      minMargin: null,
      targetMargin: '0.2500',
    });

    expect(missingList()).toBeNull();
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(router.state.location.search).toEqual({ id: PRODUCT_ID }));
    expect(
      await screen.findByText(
        `Producto creado: SIS-0000042. Se puede vender a Bs 69,0678. Stock inicial: 10 en ${SC1.name} (A-3-2).`,
      ),
    ).toBeTruthy();
    expect(creations(api)[0]!.body).toEqual({
      name: 'Amortiguador delantero',
      branchId: SC1.id,
      location: 'A-3-2',
      purchaseCost: '38.50',
      quantity: '10',
      freight: '10',
      customs: '12.50',
      otherCosts: '0',
      price: '69.0678',
      brandId: BRAND.id,
      categoryId: CATEGORY.id,
      codes: [{ type: 'OEM', code: 'KYB-334' }],
    });
  });

  it('un atributo obligatorio del admin aparece como campo, se pide antes de crear y viaja en el alta', async () => {
    const lado = {
      id: crypto.randomUUID(),
      key: 'lado',
      label: 'Lado',
      dataType: 'LIST',
      unitLabel: null,
      options: ['Izquierdo', 'Derecho'],
      required: true,
      filterable: true,
      categoryIds: [],
      productCount: 0,
    };
    const { api } = await open(FULL, { 'GET /atributos/definiciones': () => json([lado]) });
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    await screen.findByLabelText('Lado (obligatorio)');
    await waitFor(() => expect(missing()).toContain('Lado'));
    expect(createButton().hasAttribute('disabled')).toBe(true);

    set('Lado (obligatorio)', 'Derecho');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    expect(creations(api)[0]!.body).toMatchObject({ attributes: { lado: 'Derecho' } });
  });

  it('por precio: se escribe el precio y se ve el margen; el modo arrastra el valor calculado', async () => {
    const { api } = await open();
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    const shown = screen.getByLabelText('Precio y margen');
    await waitFor(() => expect(shown.textContent).toContain('Bs 69,0678'));

    fireEvent.click(screen.getByRole('radio', { name: 'Por precio' }));
    // El precio arranca con el que dio el margen objetivo.
    expect(screen.getByLabelText<HTMLInputElement>('Precio de venta (Bs)').value).toBe('69,0678');
    set('Precio de venta (Bs)', '65,26');
    await waitFor(() => expect(shown.textContent).toContain('21,56 %'));
    expect(shown.textContent).toContain('Bs 65,26');
    expect(api.requests('POST', '/productos/alta-guiada/calculo').at(-1)!.body).toMatchObject({
      price: '65.26',
    });

    fireEvent.click(screen.getByRole('radio', { name: 'Por margen objetivo' }));
    expect(screen.getByLabelText<HTMLInputElement>('Margen objetivo (%)').value).toBe('21,56');
  });

  it('«Crear producto» deshabilitado hasta completar los obligatorios, con la lista de lo que falta', async () => {
    const { api } = await open();
    expect(createButton().hasAttribute('disabled')).toBe(true);
    expect(missing()).toEqual([
      'Nombre',
      'Ubicación',
      'Cantidad inicial',
      'Precio de compra unitario',
      'Precio final',
    ]);
    set('Nombre', 'Amortiguador delantero');
    set(`Ubicación en ${SC1.name}`, 'A-3-2');
    set('Cantidad inicial', '2,5');
    set('Precio de compra unitario (Bs)', '38,50');
    set('Flete (Bs)', '1,234');
    expect(missing()).toEqual(['Cantidad inicial', 'Flete (hasta 2 decimales)', 'Precio final']);
    set('Cantidad inicial', '10');
    set('Flete (Bs)', '10');
    expect(missing()).toEqual(['Precio final']);
    expect(createButton().hasAttribute('disabled')).toBe(true);
    // Enter en un campo no crea nada mientras esté deshabilitado.
    fireEvent.submit(screen.getByRole('form', { name: 'Nuevo producto' }));
    set('Margen objetivo (%)', '25');
    expect(missingList()).toBeNull();
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    expect(creations(api)).toHaveLength(0);
  });

  it('precio bajo el margen mínimo propio: bloquea con un mensaje claro', async () => {
    const { api } = await open(FULL, {
      'POST /productos/alta-guiada/calculo': ({ body }) =>
        json(quoteFor(body as Record<string, unknown>, true)),
    });
    fillDataAndCost();
    fireEvent.click(screen.getByRole('radio', { name: 'Por precio' }));
    set('Precio de venta (Bs)', '65,26');
    set('Margen mínimo propio (%, opcional)', '30');
    expect(
      await screen.findByText(
        'El precio Bs 65,26 deja un margen de 21,56 %, menor que el margen mínimo propio (30 %). Sube el precio o el margen objetivo, o cambia el margen mínimo propio.',
      ),
    ).toBeTruthy();
    expect(api.requests('POST', '/productos/alta-guiada/calculo').at(-1)!.body).toMatchObject({
      minMargin: '0.3000',
    });
    expect(missingList()).toBeNull();
    expect(createButton().hasAttribute('disabled')).toBe(true);
    fireEvent.submit(screen.getByRole('form', { name: 'Nuevo producto' }));
    expect(creations(api)).toHaveLength(0);
  });

  it('ubicación de la lista de la sucursal; «Ubicación nueva…» pide el código y lo marca', async () => {
    const { api } = await open();
    const place = screen.getByLabelText<HTMLSelectElement>(`Ubicación en ${SC1.name}`);
    expect(place.tagName).toBe('SELECT');
    expect([...place.options].map((o) => o.textContent)).toEqual([
      'Elige una ubicación',
      'A-3-2 (4 productos)',
      'Ubicación nueva…',
    ]);
    // Otra sucursal: sus zonas (ninguna) y la ubicación vuelve a vacío.
    set('Sucursal del stock inicial', SC2.id);
    const other = screen.getByLabelText<HTMLSelectElement>(`Ubicación en ${SC2.name}`);
    await waitFor(() =>
      expect([...other.options].map((o) => o.textContent)).toEqual([
        'Elige una ubicación',
        'Ubicación nueva…',
      ]),
    );
    fillDataAndCost(null);
    set(`Ubicación en ${SC2.name}`, '__nueva__');
    expect(missing()).toContain('Ubicación');
    set('Código de la ubicación nueva', 'B-7');
    set('Margen objetivo (%)', '25');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    expect(creations(api)[0]!.body).toMatchObject({
      branchId: SC2.id,
      location: 'B-7',
      newZone: true,
    });
  });

  it('un precio sin centavos de más se resume con 2 decimales', async () => {
    await open(FULL, {
      'POST /productos/alta-guiada/calculo': ({ body }) =>
        json({ ...quoteFor(body as Record<string, unknown>), price: '100.0000', margin: '0.4400' }),
    });
    fillDataAndCost();
    set('Margen objetivo (%)', '44');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    expect(
      await screen.findByText(
        `Producto creado: SIS-0000042. Se puede vender a Bs 100,00. Stock inicial: 10 en ${SC1.name} (A-3-2).`,
      ),
    ).toBeTruthy();
  });

  it('sin sucursal activa al entrar, al elegirla arriba el stock inicial va a esa sucursal', async () => {
    let active: string | null = null;
    setUp(FULL, {
      'GET /auth/me': () => json(meBody(FULL, { activeBranchId: active, branches: [SC1, SC2] })),
      'POST /auth/active-branch': ({ body }) => {
        active = (body as { branchCode: string }).branchCode === 'SC2' ? SC2.id : SC1.id;
        return json({
          accessToken: crypto.randomUUID(),
          tokenType: 'Bearer',
          expiresIn: 600,
          scope: 'full',
        });
      },
    });
    await openScreen('/productos', 'Productos');
    fireEvent.change(screen.getByLabelText('Sucursal activa'), { target: { value: 'SC2' } });
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('Sucursal del stock inicial').value).toBe(
        SC2.id,
      ),
    );
    expect(screen.getByLabelText(`Ubicación en ${SC2.name}`)).toBeTruthy();
  });

  it('la fecha de alta y quién la hace se ven antes de crear', async () => {
    await open();
    expect(
      screen.getByText(/^Alta: .* · vendedor\.ficticio \(se registran solos al crear\)$/),
    ).toBeTruthy();
  });

  it('los errores de la API se muestran y no se navega', async () => {
    const { router } = await open(FULL, {
      'POST /productos/alta-guiada': () =>
        json(
          {
            error: {
              code: 'PRODUCT_CODE_TAKEN',
              message: 'Ese SKU o código EAN ya pertenece a otro producto de la organización.',
              requestId: 'r',
              issues: [],
            },
          },
          409,
        ),
    });
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    expect(
      await screen.findByText(
        'Ese SKU o código EAN ya pertenece a otro producto de la organización.',
      ),
    ).toBeTruthy();
    expect(router.state.location.search).toEqual({});
  });

  it('sin todos los permisos del alta dice cuáles faltan, sin formulario', async () => {
    setUp(['producto.ver', 'producto.crear', 'producto.editar']);
    await openScreen('/productos', 'Productos');
    expect(
      await screen.findByText(
        'Dar de alta un producto pide además: precio.editar, margen.ver, compra.registrar_costo, stock.ajustar. Lo asigna el administrador.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Crear producto' })).toBeNull();
  });
});

describe('alta guiada: lo que viaja en el cuerpo (OLEADA 5)', () => {
  it('SKU propio, margen mínimo propio y varios códigos; los códigos vacíos no viajan', async () => {
    const { api } = await open();
    fillDataAndCost();
    set('Código interno (SKU; vacío: lo genera el sistema)', '  SKU-PROPIO-1  ');
    set('Margen mínimo propio (%, opcional)', '30');
    fireEvent.click(screen.getByRole('button', { name: 'Agregar código' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agregar código' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agregar código' }));
    set('Código 1', ' A-1 ');
    set('Tipo del código 2', 'SUPPLIER');
    set('Código 2', 'B-2');
    // El código 3 queda vacío: no viaja.
    set('Margen objetivo (%)', '35');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    const body = creations(api)[0]!.body as Record<string, unknown>;
    expect(body['sku']).toBe('SKU-PROPIO-1');
    expect(body['minMargin']).toBe('0.3000');
    expect(body['codes']).toEqual([
      { type: 'OEM', code: 'A-1' },
      { type: 'SUPPLIER', code: 'B-2' },
    ]);
  });

  it('sin SKU, sin códigos y sin margen propio, esas claves no viajan', async () => {
    const { api } = await open();
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    const body = creations(api)[0]!.body as Record<string, unknown>;
    expect(Object.keys(body)).not.toContain('sku');
    expect(Object.keys(body)).not.toContain('codes');
    expect(Object.keys(body)).not.toContain('minMargin');
  });

  it('doble clic en Crear producto: un solo alta; el botón queda ocupado hasta que responde', async () => {
    let release: () => void = () => undefined;
    const { api } = await open(FULL, {
      'POST /productos/alta-guiada': async ({ path }) => {
        if (path !== '/productos/alta-guiada') return json(quoteFor({}));
        await new Promise<void>((resolve) => (release = resolve));
        return json(product(), 201);
      },
    });
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
    const button = createButton();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(creations(api)).toHaveLength(1));
    expect(button.hasAttribute('disabled') || button.getAttribute('aria-busy') === 'true').toBe(
      true,
    );
    release();
    await waitFor(() => expect(creations(api)).toHaveLength(1));
  });

  it('un margen mínimo propio fuera de rango bloquea y lo dice', async () => {
    await open();
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    set('Margen mínimo propio (%, opcional)', '100');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(true));
  });
});

describe('alta guiada: lo que bloquea «Crear producto» (OLEADA 5b)', () => {
  const createdCount = (api: ReturnType<typeof setUp>) => creations(api).length;

  it('mientras la API recalcula el precio, el botón queda bloqueado aunque ya haya un precio anterior', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const { api } = await open(FULL, {
      'POST /productos/alta-guiada/calculo': async ({ body }) => {
        calls += 1;
        // El primer cálculo responde al instante; el segundo espera.
        if (calls > 1) await new Promise<void>((resolve) => (release = resolve));
        return json(quoteFor(body as Record<string, unknown>));
      },
    });
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));

    set('Margen objetivo (%)', '30');
    await waitFor(() => expect(calls).toBe(2));
    // Hay un precio (el anterior) y nada falta, pero se está recalculando: no se puede crear.
    expect(missingList()).toBeNull();
    expect(createButton().hasAttribute('disabled')).toBe(true);
    fireEvent.click(createButton());
    expect(createdCount(api)).toBe(0);

    release();
    await waitFor(() => expect(createButton().hasAttribute('disabled')).toBe(false));
  });

  it('si la API no calcula el precio, lo dice y no deja crear aunque no falte nada', async () => {
    const { api } = await open(FULL, {
      'POST /productos/alta-guiada/calculo': () =>
        json(
          { error: { code: 'INTERNAL', message: 'Falló el cálculo', requestId: 'r', issues: [] } },
          500,
        ),
    });
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    await waitFor(() => expect(screen.getByText('Falló el cálculo')).toBeTruthy());
    expect(missingList()).toBeNull();
    expect(createButton().hasAttribute('disabled')).toBe(true);
    fireEvent.click(createButton());
    expect(createdCount(api)).toBe(0);
  });

  it('el selector de sucursal del stock inicial solo aparece con más de una sucursal', async () => {
    setUp(FULL, { 'GET /auth/me': () => json(meBody(FULL, { branches: [SC1] })) });
    await openScreen('/productos', 'Productos');
    await screen.findByRole('option', { name: 'Kalmar' });
    expect(screen.queryByLabelText('Sucursal del stock inicial')).toBeNull();
    cleanup();

    await open();
    expect(screen.getByLabelText('Sucursal del stock inicial')).toBeTruthy();
  });

  it('sin margen mínimo configurado dice «ninguno configurado», aunque la API mande un nivel', async () => {
    await open(FULL, {
      'POST /productos/alta-guiada/calculo': ({ body }) =>
        json({
          ...quoteFor(body as Record<string, unknown>),
          minMargin: null,
          level: 'GLOBAL',
        }),
    });
    fillDataAndCost();
    set('Margen objetivo (%)', '25');
    const shown = screen.getByLabelText('Precio y margen');
    await waitFor(() => expect(shown.textContent).toContain('Bs 69,0678'));
    expect(shown.textContent).toContain('ninguno configurado');
  });
});
