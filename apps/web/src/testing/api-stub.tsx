import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { expect, vi } from 'vitest';
import { App } from '../app/App';
import { createAppRouter } from '../app/router';

// API simulada para los tests de pantallas: cada ruta responde con su manejador. La clave es
// "MÉTODO /ruta" sin /api/v1, y se elige la más larga que sea prefijo de la URL pedida.

export interface StubRequest {
  method: string;
  path: string;
  /** JSON ya leído; un archivo (Blob) llega tal cual. */
  body: unknown;
  contentType: string | undefined;
}
export type Handler = (request: StubRequest) => Response | Promise<Response>;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

export function apiError(status: number, code: string, message = `mensaje de ${code}`): Response {
  return json({ error: { code, message, requestId: 'req-prueba' } }, status);
}

export const SC1 = { id: '018f0000-0000-7000-8000-0000000000a1', code: 'SC1', name: 'Sucursal 1' };
export const SC2 = { id: '018f0000-0000-7000-8000-0000000000a2', code: 'SC2', name: 'Sucursal 2' };

export const SELLER_PERMISSIONS = [
  'producto.ver',
  'stock.ver',
  'stock.ver_otras_sucursales',
  'venta.crear',
];
export const ADMIN_PERMISSIONS = [
  ...SELLER_PERMISSIONS,
  'producto.ver_costo',
  'margen.ver',
  'producto.crear',
  'producto.editar',
  'precio.editar',
  'compra.crear',
  'compra.registrar_costo',
  'compra.confirmar',
  'compra.recepcionar',
  'venta.bajo_margen',
];

export function meBody(
  permissions: readonly string[],
  {
    activeBranchId = SC1.id,
    branches = [SC1],
  }: { activeBranchId?: string | null; branches?: (typeof SC1)[] } = {},
) {
  return {
    user: { id: crypto.randomUUID(), username: 'vendedor.ficticio', status: 'ACTIVE' },
    organizationId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    activeBranchId,
    accessibleBranchIds: branches.map((b) => b.id),
    scope: 'full',
    branches,
    permissions: [...permissions],
  };
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

const fullSession = () =>
  json({ accessToken: crypto.randomUUID(), tokenType: 'Bearer', expiresIn: 600, scope: 'full' });

export function stubApi(routes: Record<string, Handler>) {
  const seen: StubRequest[] = [];
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const path = urlOf(input).replace(/^.*\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    const contentType = (init?.headers as Record<string, string> | undefined)?.['content-type'];
    const request = { method, path, body, contentType };
    seen.push(request);
    // Por defecto hay sesión de tienda; un test puede responder el refresh a su manera.
    if (path === '/auth/refresh' && !routes['POST /auth/refresh']) return fullSession();
    const key = Object.keys(routes)
      .filter((k) => {
        const [m, prefix] = k.split(' ');
        return m === method && path.startsWith(prefix!);
      })
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return apiError(404, 'NOT_FOUND', `sin manejador para ${method} ${path}`);
    return routes[key]!(request);
  });
  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    /** Peticiones hechas con ese método a rutas que empiezan con el prefijo. */
    requests: (method: string, prefix: string) =>
      seen.filter((r) => r.method === method && r.path.startsWith(prefix)),
  };
}

/** Abre la app en la ruta, con sesión completa, y espera el título de la pantalla. */
export async function openScreen(path: string, title: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(<App router={router} />);
  await screen.findByRole('heading', { level: 1, name: title });
  // Las pantallas del mostrador muestran su contenido cuando llegan los permisos de /auth/me.
  await waitFor(() => expect(screen.getByRole('main').getAttribute('aria-busy')).toBeNull());
  return router;
}

/** jsdom no implementa showModal ni close: lo mínimo para abrir y cerrar un <dialog>. */
export function installDialogPolyfill() {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}
