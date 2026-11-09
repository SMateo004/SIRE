import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { type DeclaredRoute, readRouteAccess, ValidationError } from '../../infra/http/index.js';
import { appRoutes } from '../../testing/app-routes.js';
import { PermissionGuard } from './internal/permission.guard.js';
import type { PermissionService } from './internal/permission.service.js';

// B6-06: cualquier campo desconocido en una ruta @Self da 422, en el body o en la query.
const guard = new PermissionGuard({} as PermissionService);
const auth = { account: { id: 'user-1', organizationId: 'org-1' }, branchId: null };

function context(route: DeclaredRoute, body: unknown, query: object): ExecutionContext {
  return {
    getHandler: () => route.handler,
    getClass: () => route.controller,
    switchToHttp: () => ({ getRequest: () => ({ auth, body, query, params: {} }) }),
  } as unknown as ExecutionContext;
}

describe('esquema estricto en las rutas @Self', async () => {
  const routes = (await appRoutes()).filter(
    (route) => readRouteAccess(route.handler, route.controller)?.kind === 'self',
  );

  it('hay rutas @Self que comprobar', () => {
    expect(routes.length).toBe(11);
  });

  it.each(routes.map((route) => [route.label, route] as const))(
    '%s rechaza un campo desconocido en el body y en la query',
    async (_label, route) => {
      for (const [body, query] of [
        [{ campoDesconocido: 'x' }, {}],
        [{}, { campoDesconocido: 'x' }],
      ] as const) {
        const error: unknown = await guard
          .canActivate(context(route, body, query))
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).getStatus()).toBe(422);
      }
    },
  );
});
