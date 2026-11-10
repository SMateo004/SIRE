import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type DeclaredRoute, readRouteAccess, ValidationError } from '../../infra/http/index.js';
import { appRoutes } from '../../testing/app-routes.js';
import { PermissionGuard } from './internal/permission.guard.js';
import type { PermissionService } from './internal/permission.service.js';

// B6-06: cualquier campo desconocido en una ruta @Self da 422, en el body o en la query.
const guard = new PermissionGuard({} as PermissionService);
const auth = { account: { id: 'user-1', organizationId: 'org-1' }, branchId: null };

// Cuerpo válido de cada ruta: sin él, el 422 saldría del cuerpo y no probaría la query. Una ruta
// nueva con cuerpo obligatorio falla aquí hasta sumar el suyo.
const secret = randomBytes(18).toString('base64url');
const VALID_BODY: Record<string, object> = {
  'POST auth/password': { currentPassword: secret, newPassword: `${secret}-nueva` },
  'POST auth/reauth': { currentPassword: secret },
  'POST auth/active-branch': { branchCode: 'SC1' },
  'POST auth/mfa/enroll/confirm': { code: '000000' },
  'POST auth/mfa/verify': { code: '000000' },
  'POST auth/mfa/step-up': { code: '000000' },
  'POST auth/mfa/recovery-codes': { code: '000000' },
};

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
    expect(routes.length).toBe(12);
  });

  it.each(routes.map((route) => [route.label, route] as const))(
    '%s rechaza un campo desconocido en el body y en la query',
    async (label, route) => {
      const valid = VALID_BODY[label] ?? {};
      for (const [body, query] of [
        [{ ...valid, campoDesconocido: 'x' }, {}],
        [valid, { campoDesconocido: 'x' }],
      ] as const) {
        const error: unknown = await guard
          .canActivate(context(route, body, query))
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).getStatus()).toBe(422);
        expect(JSON.stringify((error as ValidationError).issues)).toContain('campoDesconocido');
      }
    },
  );
});
