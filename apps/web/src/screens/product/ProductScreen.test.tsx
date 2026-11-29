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
  it('alta con marca, categoría, códigos, ubicación por sucursal y margen mínimo', async () => {
    const api = setUp(ADMIN_PERMISSIONS, { 'POST /productos': () => json(product(), 201) });
    const router = await openScreen('/productos', 'Productos');
    await screen.findByRole('option', { name: 'Kalmar' });

    set('Nombre', '  Bujía iridio Kalmar ');
    set('Marca', BRAND.id);
    set('Categoría', CATEGORY.id);
    fireEvent.click(screen.getByRole('button', { name: 'Agregar código' }));
    set('Tipo del código 1', 'OEM');
    set('Código 1', 'KAL-90210');
    set(`Ubicación en ${SC1.name}`, 'a-1');
    set('Margen mínimo propio (%)', '25');
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));

    await waitFor(() => expect(router.state.location.search).toEqual({ id: PRODUCT_ID }));
    expect(await screen.findByText('Producto creado: SIS-0000009.')).toBeTruthy();
    expect(api.requests('POST', '/productos')[0]!.body).toEqual({
      name: 'Bujía iridio Kalmar',
      brandId: BRAND.id,
      categoryId: CATEGORY.id,
      codes: [{ type: 'OEM', code: 'KAL-90210' }],
      locations: [{ branchId: SC1.id, location: 'a-1' }],
      minMargin: '0.2500',
    });
  });

  it('sin precio.editar ni margen.ver no hay margen mínimo; el SKU vacío lo genera la base', async () => {
    const api = setUp(EDITOR, { 'POST /productos': () => json(product(), 201) });
    await openScreen('/productos', 'Productos');
    await screen.findByLabelText('Nombre');
    expect(screen.queryByLabelText('Margen mínimo propio (%)')).toBeNull();
    expect(screen.getByLabelText('SKU (vacío: lo genera el sistema)')).toBeTruthy();
    set('Nombre', 'Filtro de aceite');
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));
    await screen.findByText('Producto creado: SIS-0000009.');
    expect(api.requests('POST', '/productos')[0]!.body).toEqual({ name: 'Filtro de aceite' });
  });

  it('un margen fuera de 0 a 99,99 % no se envía', async () => {
    const api = setUp(ADMIN_PERMISSIONS);
    await openScreen('/productos', 'Productos');
    set('Nombre', 'Filtro');
    set('Margen mínimo propio (%)', '120');
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));
    expect(
      await screen.findByText('Margen entre 0 y 99,99 %, con hasta 2 decimales.'),
    ).toBeTruthy();
    expect(api.requests('POST', '/productos')).toHaveLength(0);
  });

  it('edición: solo viaja lo que cambió, con agregar y quitar códigos y una sucursal nueva', async () => {
    const api = setUp(ADMIN_PERMISSIONS, {
      [`PATCH /productos/${PRODUCT_ID}`]: () =>
        json(product({ name: 'Bujía iridio Kalmar NGK', status: 'DISCONTINUED' })),
    });
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    await screen.findByDisplayValue('Bujía iridio Kalmar');
    // La ubicación ya asignada no se edita aquí: cambiarla es una reubicación (stock.reubicar).
    expect(screen.getByText(`${SC1.name}: A-1`)).toBeTruthy();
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
    set(`Ubicación en ${SC2.name}`, 'B-7');
    set('Motivo del cambio (opcional)', 'Cambio de proveedor');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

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

  it('sin precio.editar no se ofrece fijar el precio', async () => {
    setUp(EDITOR);
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    await screen.findByDisplayValue('Bujía iridio Kalmar');
    expect(screen.queryByRole('form', { name: 'Precio de venta' })).toBeNull();
  });

  it('sin cambios no envía nada', async () => {
    const api = setUp(ADMIN_PERMISSIONS);
    await openScreen(`/productos?id=${PRODUCT_ID}`, 'Productos');
    await screen.findByDisplayValue('Bujía iridio Kalmar');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No hay cambios para guardar.')).toBeTruthy();
    expect(api.requests('PATCH', '/productos')).toHaveLength(0);
  });

  it('los errores de validación de la API se muestran', async () => {
    setUp(ADMIN_PERMISSIONS, {
      'POST /productos': () =>
        json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Datos inválidos',
              requestId: 'r',
              issues: [{ path: 'codes.0.code', message: 'El código ya existe' }],
            },
          },
          422,
        ),
    });
    await openScreen('/productos', 'Productos');
    set('Nombre', 'Filtro');
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));
    expect(await screen.findByText('Datos inválidos: El código ya existe')).toBeTruthy();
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
});
