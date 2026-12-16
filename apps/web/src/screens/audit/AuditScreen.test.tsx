// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditQuery } from '../../api/audit';
import { clearAccessToken } from '../../session/access-token';
import { installDialogPolyfill, json, meBody, openScreen, stubApi } from '../../testing/api-stub';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';
import { detailLines, rangeProblem } from './audit-rules';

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

const ADMIN_ID = '018f0000-0000-7000-8000-0000000000c1';
const OPTIONS = {
  actions: [
    { action: 'user.created', category: 'domain' },
    { action: 'auth.locked', category: 'security' },
  ],
  entityTypes: ['app_user', 'transfer'],
  users: [{ id: ADMIN_ID, username: 'admin', fullName: 'Administrador' }],
};
const event = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  occurredAt: '2026-12-04T14:00:00.000Z',
  category: 'domain',
  action: 'user.created',
  entityType: 'app_user',
  entityId: 'u-1',
  actor: { id: ADMIN_ID, username: 'admin', fullName: 'Administrador' },
  approver: null,
  branchId: null,
  reason: null,
  requestId: 'req-1',
  before: null,
  after: { username: 'ana', status: 'PENDING_PASSWORD_CHANGE' },
  ...over,
});

describe('reglas de la auditoría', () => {
  it('aplana el detalle en líneas legibles, con los nombres del glosario', () => {
    expect(
      detailLines({
        roles: [{ name: 'Vendedor' }, { name: 'Almacenista' }],
        attributes: { rosca: 'M20' },
        failedLoginCount: 0,
        status: 'PENDING_PASSWORD_CHANGE',
        sessionRevoked: true,
        permissions: ['producto.ver'],
        parentId: null,
      }),
    ).toEqual([
      'Roles › 1 › Nombre: Vendedor',
      'Roles › 2 › Nombre: Almacenista',
      'Atributos › Rosca: M20',
      'Intentos fallidos de ingreso: 0',
      'Estado: Debe cambiar la contraseña',
      'Sesión cerrada: Sí',
      'Permisos: producto.ver',
      'Categoría superior: —',
    ]);
  });
  it('ninguna línea deja una clave técnica a la vista', () => {
    const lines = detailLines({
      someNewTechnicalKey: 'x',
      cancelled_movements: 2,
      nested: { deepKey: { leafValue: true } },
    });
    expect(lines).toEqual([
      'Some new technical key: x',
      'Cancelled movements: 2',
      'Nested › Deep key › Leaf value: Sí',
    ]);
    for (const line of lines) expect(line).not.toMatch(/[a-z][A-Z]|_|\./);
  });
  it('el rango de fechas no puede estar al revés', () => {
    expect(rangeProblem('2026-12-05', '2026-12-01')).toMatch(/no puede ser posterior/);
    expect(rangeProblem('2026-12-01', '2026-12-05')).toBeNull();
    expect(rangeProblem('', '2026-12-05')).toBeNull();
    expect(rangeProblem('2026-12-01', '2026-12-01')).toBeNull();
  });
  it('«hasta» incluye todo el día en hora de Bolivia', () => {
    const q = new URLSearchParams(auditQuery({ from: '2026-12-01', to: '2026-12-02' }));
    expect(q.get('from')).toBe('2026-12-01T00:00:00-04:00');
    expect(q.get('to')).toBe('2026-12-03T00:00:00-04:00');
    expect(q.get('limit')).toBe('50');
  });
});

describe('auditoría', () => {
  it('lista eventos, filtra en el servidor y pagina con el cursor', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(['auditoria.ver'])),
      'GET /auditoria/options': () => json(OPTIONS),
      'GET /auditoria': ({ path }) =>
        path.includes('cursor=c2')
          ? json({
              items: [event({ action: 'auth.locked', category: 'security', entityId: 'u-3' })],
              nextCursor: null,
            })
          : path.includes('action=user.created')
            ? json({ items: [event({ entityId: 'u-9' })], nextCursor: null })
            : json({ items: [event(), event({ entityId: 'u-2' })], nextCursor: 'c2' }),
    });
    await openScreen('/auditoria', 'Auditoría');
    const table = await screen.findByRole('table', { name: 'Eventos registrados' });
    expect(within(table).getAllByText('Administrador')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Ver más eventos' }));
    expect(await screen.findByText('· Seguridad')).toBeTruthy();
    // Las páginas se suman: lo de antes sigue en la tabla.
    expect(screen.getByText('u-2')).toBeTruthy();
    expect(await screen.findByText('No hay más eventos.')).toBeTruthy();
    expect(api.requests('GET', '/auditoria?').some((r) => r.path.includes('cursor=c2'))).toBe(true);
    fireEvent.change(screen.getByLabelText('Acción'), { target: { value: 'user.created' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
    await waitFor(() => expect(screen.queryByText('u-2')).toBeNull());
    expect(screen.getByText('u-9')).toBeTruthy();
  });

  it('el detalle muestra antes y después en líneas y el motivo, sin JSON crudo', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(['auditoria.ver'])),
      'GET /auditoria/options': () => json(OPTIONS),
      'GET /auditoria': () =>
        json({
          items: [event({ reason: 'Alta en mostrador', before: { status: 'ACTIVE' } })],
          nextCursor: null,
        }),
    });
    await openScreen('/auditoria', 'Auditoría');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle de user.created' }));
    const dialog = await screen.findByRole('dialog', { name: 'Detalle: user.created' });
    expect(within(dialog).getByText('Motivo: Alta en mostrador')).toBeTruthy();
    expect(within(dialog).getByText('Estado: Activo')).toBeTruthy();
    expect(within(dialog).getByText('Usuario: ana')).toBeTruthy();
    expect(within(dialog).getByText('Estado: Debe cambiar la contraseña')).toBeTruthy();
    expect(dialog.textContent).not.toContain('{');
    expect(dialog.textContent).not.toMatch(/username|status:|PENDING_/);
  });

  it('un rango al revés bloquea el filtro y sin eventos guía qué hacer', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(['auditoria.ver'])),
      'GET /auditoria/options': () => json(OPTIONS),
      'GET /auditoria': () => json({ items: [], nextCursor: null }),
    });
    await openScreen('/auditoria', 'Auditoría');
    expect(await screen.findByText('No hay eventos con esos filtros.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-12-05' } });
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-01' } });
    expect(screen.getByText(/no puede ser posterior/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Filtrar' }).disabled).toBe(true);
    expect(api.requests('GET', '/auditoria?')).toHaveLength(1);
  });

  it('el menú muestra Auditoría solo con auditoria.ver', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(['producto.ver'])),
      'GET /catalog/search': () => json({ items: [], total: 0 }),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    expect(screen.queryByRole('link', { name: /Auditoría/ })).toBeNull();
  });
});
