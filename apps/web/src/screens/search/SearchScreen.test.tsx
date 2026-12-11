// @vitest-environment jsdom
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
  SELLER_PERMISSIONS,
  stubApi,
} from '../../testing/api-stub';
import { equivalentsBody, item, searchBody } from '../../testing/catalog-fixtures';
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

/** Última petición de resultados (las de facetas van aparte, con facets=only). */
function lastResultsPath(api: { requests: (method: string, path: string) => { path: string }[] }) {
  return api
    .requests('GET', '/catalog/search')
    .filter((r) => r.path.includes('facets=none'))
    .at(-1)?.path;
}

function searchFor(text: string) {
  const box = screen.getByLabelText('Buscar por código, nombre o vehículo');
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest('form')!);
}

describe('buscar repuestos', () => {
  it('muestra precio, stock por sucursal y ubicación; las parciales debajo, aparte', async () => {
    const exact = item({ name: 'Bujía iridio Kalmar', price: '50.00' });
    const partial = item({ name: 'Bujía Kalmor', match: 'PARTIAL', price: null });
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([exact, partial])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    // El cuadro de búsqueda tiene el foco al abrir: se escribe sin tocar el mouse.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByLabelText('Buscar por código, nombre o vehículo'),
      ),
    );

    searchFor('bujia kalmar');

    const exactList = await screen.findByRole('list', { name: 'Coincidencias' });
    const first = within(exactList).getByRole('article', { name: 'Bujía iridio Kalmar' });
    expect(within(first).getByText('Bs 50,00')).toBeTruthy();
    expect(within(first).getByText('Alta: 30/11/2026, 10:05 · admin')).toBeTruthy();
    const rows = within(first)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows).toEqual([
      'SucursalCantidadUbicación',
      `${SC1.name}5A-1`,
      `${SC2.name}0Sin permiso`,
    ]);
    const partialList = screen.getByRole('list', { name: 'Parecidos' });
    expect(within(partialList).getByRole('article', { name: 'Bujía Kalmor' })).toBeTruthy();
    expect(within(partialList).getByText('Precio pendiente: no se puede vender')).toBeTruthy();
    // Primero los resultados; las facetas se piden aparte.
    expect(api.requests('GET', '/catalog/search')[0]!.path).toBe(
      '/catalog/search?q=bujia+kalmar&facets=none',
    );
    await waitFor(() =>
      expect(api.requests('GET', '/catalog/search').map((r) => r.path)).toContain(
        '/catalog/search?q=bujia+kalmar&facets=only',
      ),
    );
  });

  it('con un vehículo en el texto: lo dice arriba y marca cada repuesto compatible con sus notas', async () => {
    const fits = {
      ...item({ name: 'Filtro de aceite Corolla' }),
      compatibility: { status: 'COMPATIBLE' as const, notes: 'Motor 1.8' },
    };
    const plain = {
      ...item({ name: 'Filtro alternativo' }),
      compatibility: { status: 'COMPATIBLE' as const, notes: null },
    };
    const body = searchBody([fits, plain]);
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () =>
        json({
          ...body,
          query: {
            ...body.query,
            detectedVehicle: { make: 'Toyota', model: 'Corolla', year: 2010 },
          },
        }),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('corolla 2010 filtro aceite');
    expect(
      await screen.findByText(
        'Vehículo: Toyota Corolla 2010. Se muestran solo los repuestos compatibles.',
      ),
    ).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Coincidencias' });
    expect(
      within(within(list).getByRole('article', { name: 'Filtro de aceite Corolla' })).getByText(
        'Compatible · Motor 1.8',
      ),
    ).toBeTruthy();
    expect(
      within(within(list).getByRole('article', { name: 'Filtro alternativo' })).getByText(
        'Compatible',
      ),
    ).toBeTruthy();
  });

  it('sin vehículo reconocido no hay aviso ni marca de compatible', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([item({ name: 'Bujía iridio' })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia');
    await screen.findByRole('list', { name: 'Coincidencias' });
    expect(screen.queryByText(/^Vehículo:/)).toBeNull();
    expect(screen.queryByText(/^Compatible/)).toBeNull();
  });

  it('el costo real solo aparece con producto.ver_costo', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_PERMISSIONS)),
      'GET /catalog/search': () =>
        json(searchBody([item({ name: 'Bujía iridio Kalmar', realCost: '20.000000' })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia');
    expect(await screen.findByText('Costo real: Bs 20,00')).toBeTruthy();
  });

  it('sin producto.ver_costo no hay costo aunque llegara en la respuesta', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () =>
        json(searchBody([item({ name: 'Bujía iridio Kalmar', realCost: '20.000000' })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia');
    await screen.findByRole('article', { name: 'Bujía iridio Kalmar' });
    expect(screen.queryByText(/Costo real/)).toBeNull();
  });

  it('sin stock y con equivalentes: muestra solos los equivalentes con stock y dónde', async () => {
    const none = item({
      name: 'Bujía platino Kalmar',
      hasEquivalents: true,
      stock: [
        { branch: SC1, quantity: '0.000', location: 'A-2' },
        { branch: SC2, quantity: '0.000', location: null },
      ],
    });
    const withStock = {
      ...item({
        name: 'Bujía cobre Kalmar',
        stock: [
          { branch: SC1, quantity: '0.000', location: 'A-3' },
          { branch: SC2, quantity: '3.000', location: null },
        ],
      }),
      equivalenceType: 'IDENTICAL' as const,
    };
    const empty = {
      ...item({ name: 'Calentador Ventrix', stock: [] }),
      equivalenceType: 'ALTERNATIVE' as const,
    };
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([none])),
      'GET /catalog/products/': () => json(equivalentsBody([withStock, empty])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia platino');
    const card = await screen.findByRole('article', { name: 'Bujía platino Kalmar' });
    expect(within(card).getByText('Sin stock en ninguna sucursal')).toBeTruthy();

    // Sin clic: la tarjeta sin stock pide sus equivalentes al mostrarse.
    const list = await within(card).findByRole('list', { name: 'Equivalentes con stock' });
    const found = within(list).getByRole('article', { name: 'Bujía cobre Kalmar' });
    expect(within(found).getByText('Idéntico al buscado')).toBeTruthy();
    expect(within(found).getByText(`${SC2.name}: 3`)).toBeTruthy();
    // El equivalente sin stock no se ofrece.
    expect(within(list).queryByRole('article', { name: 'Calentador Ventrix' })).toBeNull();
    expect(api.requests('GET', `/catalog/products/${none.id}/equivalents`)).toHaveLength(1);
  });

  it('si los equivalentes no cargan, se puede reintentar', async () => {
    const none = item({
      name: 'Bujía platino Kalmar',
      hasEquivalents: true,
      stock: [{ branch: SC1, quantity: '0.000', location: 'A-2' }],
    });
    const withStock = {
      ...item({ name: 'Bujía cobre Kalmar' }),
      equivalenceType: 'IDENTICAL' as const,
    };
    let calls = 0;
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([none])),
      'GET /catalog/products/': () =>
        ++calls === 1
          ? json({ error: { code: 'INTERNAL', message: 'Falló el servidor' } }, 500)
          : json(equivalentsBody([withStock])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia platino');
    const card = await screen.findByRole('article', { name: 'Bujía platino Kalmar' });

    fireEvent.click(await within(card).findByRole('button', { name: 'Reintentar' }));

    const list = await within(card).findByRole('list', { name: 'Equivalentes con stock' });
    expect(within(list).getByRole('article', { name: 'Bujía cobre Kalmar' })).toBeTruthy();
  });

  it('muestra resultados al escribir, sin Enter, desde dos letras', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([item({ name: 'Bujía iridio Kalmar' })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    const box = screen.getByLabelText('Buscar por código, nombre o vehículo');

    fireEvent.change(box, { target: { value: 'b' } });
    await new Promise((r) => setTimeout(r, 400));
    expect(api.requests('GET', '/catalog/search')).toHaveLength(0);

    fireEvent.change(box, { target: { value: 'buj' } });
    fireEvent.change(box, { target: { value: 'bujia' } });
    expect(await screen.findByRole('article', { name: 'Bujía iridio Kalmar' })).toBeTruthy();
    // Solo se buscó lo último escrito, después de la pausa.
    const searches = api.requests('GET', '/catalog/search');
    expect(searches.filter((r) => r.path.includes('facets=none'))).toHaveLength(1);
    expect(searches.every((r) => r.path.includes('q=bujia'))).toBe(true);
  });

  it('con stock no ofrece equivalentes', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () =>
        json(searchBody([item({ name: 'Bujía iridio Kalmar', hasEquivalents: true })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia');
    await screen.findByRole('article', { name: 'Bujía iridio Kalmar' });
    expect(screen.queryByText('Equivalentes con stock')).toBeNull();
    expect(api.requests('GET', '/catalog/products/')).toHaveLength(0);
  });

  it('Cargar más sigue el cursor y agrega las exactas de la página siguiente', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': ({ path }) =>
        path.includes('cursor=')
          ? json(searchBody([item({ name: 'Filtro tres' })]))
          : json(
              searchBody([item({ name: 'Filtro uno' }), item({ name: 'Filtro dos' })], {
                nextCursor: 'pagina-2',
              }),
            ),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('filtro');
    await screen.findByRole('article', { name: 'Filtro dos' });

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    await screen.findByRole('article', { name: 'Filtro tres' });
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
    const next = api.requests('GET', '/catalog/search').filter((r) => r.path.includes('cursor='));
    expect(next.map((r) => r.path)).toEqual([
      '/catalog/search?q=filtro&cursor=pagina-2&facets=none',
    ]);
  });

  it('sin resultados lo dice', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('qwxz');
    expect(await screen.findByText('No hay repuestos para «qwxz».')).toBeTruthy();
    // Y da una salida: otra forma de buscar.
    expect(screen.getByText(/«corolla 2010 filtro aceite»/)).toBeTruthy();
  });

  it('al entrar guía qué escribir; Esc y «Limpiar» vuelven a ese estado con el cursor en el campo', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([item({ name: 'Bujía iridio Kalmar' })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    const start = 'Escribe un código, un nombre o un vehículo.';
    expect(screen.getByText(start)).toBeTruthy();
    expect(screen.getByRole('note', { name: 'Atajos del teclado' }).textContent).toBe(
      'Enter buscaEsc limpia la búsqueda',
    );
    const box = screen.getByLabelText<HTMLInputElement>('Buscar por código, nombre o vehículo');

    searchFor('bujia');
    await screen.findByRole('article', { name: 'Bujía iridio Kalmar' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box.value).toBe('');
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByText(start)).toBeTruthy();
    expect(document.activeElement).toBe(box);

    searchFor('bujia');
    await screen.findByRole('article', { name: 'Bujía iridio Kalmar' });
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(box.value).toBe('');
    expect(screen.queryByRole('article')).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it('con producto.editar cada resultado lleva a su edición', async () => {
    const found = item({ name: 'Bujía iridio Kalmar' });
    stubApi({
      'GET /auth/me': () => json(meBody(ADMIN_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([found])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia');
    const link = await screen.findByRole('link', { name: 'Editar Bujía iridio Kalmar' });
    expect(link.getAttribute('href')).toBe(`/productos?id=${found.id}`);
  });

  it('el vendedor no ve el enlace de edición', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': () => json(searchBody([item({ name: 'Bujía iridio Kalmar' })])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('bujia');
    await screen.findByRole('article', { name: 'Bujía iridio Kalmar' });
    expect(screen.queryByRole('link', { name: /^Editar/ })).toBeNull();
  });

  it('las facetas de atributos se dibujan, filtran con attr=clave:valor y se quitan', async () => {
    const facets = {
      brands: [],
      categories: [],
      attributes: [
        {
          key: 'material',
          label: 'Material',
          values: [
            { value: 'Acero', count: 2 },
            { value: 'Aluminio', count: 1 },
          ],
        },
        { key: 'original', label: 'Original', values: [{ value: true, count: 1 }] },
      ],
    };
    const filtered = {
      ...facets,
      attributes: [{ ...facets.attributes[0]!, values: [{ value: 'Acero', count: 2 }] }],
    };
    const api = stubApi({
      'GET /auth/me': () => json(meBody(SELLER_PERMISSIONS)),
      'GET /catalog/search': (request) =>
        json({
          ...searchBody([item({ name: 'Disco Lumina' })]),
          facets: request.path.includes('attr=') ? filtered : facets,
        }),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    searchFor('disco');
    const panel = await screen.findByRole('region', { name: 'Filtrar por' });
    const steel = within(within(panel).getByRole('group', { name: 'Material' })).getByRole(
      'button',
      { name: 'Acero (2)' },
    );
    expect(steel.getAttribute('aria-pressed')).toBe('false');
    expect(within(panel).getByRole('button', { name: 'Sí (1)' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Quitar filtros' })).toBeNull();

    fireEvent.click(steel);
    await waitFor(() =>
      expect(lastResultsPath(api)).toBe(
        '/catalog/search?q=disco&facets=none&attr=material%3AAcero',
      ),
    );
    const pressed = await within(panel).findByRole('button', { name: 'Acero (2)' });
    await waitFor(() => expect(pressed.getAttribute('aria-pressed')).toBe('true'));
    expect(within(panel).queryByRole('button', { name: 'Aluminio (1)' })).toBeNull();

    // Tocar el valor elegido lo quita; «Quitar filtros» hace lo mismo con todos.
    fireEvent.click(pressed);
    await waitFor(() => expect(lastResultsPath(api)).toBe('/catalog/search?q=disco&facets=none'));
    expect(await within(panel).findByRole('button', { name: 'Aluminio (1)' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Acero (2)' }));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Quitar filtros' }));
    await waitFor(() => expect(lastResultsPath(api)).toBe('/catalog/search?q=disco&facets=none'));
  });

  it('sin producto.ver la pantalla no busca', async () => {
    const api = stubApi({ 'GET /auth/me': () => json(meBody(['stock.ver'])) });
    await openScreen('/buscar', 'Buscar repuestos');
    expect(await screen.findByText('No tienes permiso para usar esta pantalla.')).toBeTruthy();
    expect(screen.queryByLabelText('Buscar por código, nombre o vehículo')).toBeNull();
    expect(api.requests('GET', '/catalog/search')).toHaveLength(0);
  });
});
