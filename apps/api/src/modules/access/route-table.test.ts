import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { readRouteAccess } from '../../infra/http/index.js';
import { appRoutes } from '../../testing/app-routes.js';

// B6-05: qué declara cada ruta. Una ruta nueva hace fallar este test hasta que alguien decida su
// declaración y la anote aquí: la tabla se revisa en el diff.
const EXPECTED = {
  'POST auth/login': 'public',
  'POST auth/refresh': 'public',
  'GET health/live': 'public',
  'GET health/ready': 'public',
  'GET api/docs': 'public',
  'POST auth/password': 'self',
  'POST auth/reauth': 'self',
  'POST auth/logout': 'self',
  'POST auth/logout-all': 'self',
  'GET auth/sessions': 'self',
  'GET auth/me': 'self',
  'POST auth/active-branch': 'self',
  'POST auth/mfa/enroll': 'self',
  'POST auth/mfa/enroll/confirm': 'self',
  'POST auth/mfa/verify': 'self',
  'POST auth/mfa/step-up': 'self',
  'POST auth/mfa/recovery-codes': 'self',
  'POST users/:id/password-reset': 'permission:usuario.gestionar',
  'POST users/:id/mfa-reset': 'permission:usuario.gestionar',
  // Inventario y compras: la sucursal llega en el cuerpo o en la consulta, y el handler la comprueba
  // con requireInBranch.
  'GET stock': 'permission:stock.ver',
  'POST stock/ajustes': 'permission:stock.ajustar',
  'GET productos/:id/kardex': 'permission:stock.ver',
  'POST compras': 'permission:compra.crear',
  'GET compras/:id': 'permission:compra.crear',
};

describe('declaración de las rutas de la API', () => {
  it('cada ruta tiene la declaración esperada', async () => {
    const actual = Object.fromEntries(
      (await appRoutes()).map((route) => {
        const access = readRouteAccess(route.handler, route.controller);
        const label = access?.kind === 'permission' ? `permission:${access.key}` : access?.kind;
        return [route.label, label ?? 'SIN DECLARACIÓN'];
      }),
    );
    expect(actual).toEqual(EXPECTED);
  });
});
