import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EMPTY_INPUT, readRouteAccess } from '../../infra/http/index.js';
import { appRoutes } from '../../testing/app-routes.js';
import { selfRouteProblems } from '../../testing/self-route-audit.js';

// B6-07: las rutas @Self solo actúan sobre la identidad del token. Sin lista de excepciones: una
// ruta que necesite un id ajeno lleva @RequirePermission.
const problems = (body: z.ZodType, query: z.ZodType = EMPTY_INPUT, path = 'auth/x') =>
  selfRouteProblems(path, { body, query });

describe('meta-test de @Self', () => {
  describe('detecta cada incumplimiento', () => {
    it('un parámetro de ruta', () => {
      expect(problems(EMPTY_INPUT, EMPTY_INPUT, 'users/:id/x').join()).toMatch(/parámetro/);
    });

    it('un esquema ausente', () => {
      expect(
        selfRouteProblems('auth/x', { body: undefined, query: EMPTY_INPUT } as never).join(),
      ).toMatch(/body.*falta/);
      expect(
        selfRouteProblems('auth/x', { body: EMPTY_INPUT, query: undefined } as never).join(),
      ).toMatch(/query.*falta/);
    });

    it('un objeto no estricto, en la raíz o anidado', () => {
      expect(problems(z.object({ code: z.string() })).join()).toMatch(/estricto/);
      expect(problems(z.looseObject({ code: z.string() })).join()).toMatch(/estricto/);
      expect(problems(z.strictObject({ data: z.object({ code: z.string() }) })).join()).toMatch(
        /data.*estricto/,
      );
      expect(
        problems(z.strictObject({ list: z.array(z.object({ code: z.string() })) })).join(),
      ).toMatch(/list.*estricto/);
      expect(problems(z.union([z.strictObject({}), z.object({})])).join()).toMatch(/estricto/);
    });

    it('un record, un any o una raíz que no es objeto', () => {
      expect(problems(z.record(z.string(), z.string())).join()).toMatch(/estricto/);
      expect(problems(z.strictObject({ data: z.any() })).join()).toMatch(/data.*cualquier/);
      expect(problems(z.string()).join()).toMatch(/objeto/);
    });

    it('un campo UUID, aunque el nombre no diga nada', () => {
      expect(problems(z.strictObject({ ref: z.uuid() })).join()).toMatch(/ref.*UUID/);
      expect(problems(EMPTY_INPUT, z.strictObject({ ref: z.uuid() })).join()).toMatch(/ref.*UUID/);
    });

    it.each([
      'id',
      'ids',
      'userId',
      'user_id',
      'user-id',
      'USER_ID',
      'userid',
      'targetUser',
      'sessionIds',
      'account',
      'accountNumber',
      'targets',
      'ownerName',
      'theOwner2',
    ])('el nombre %s', (name) => {
      expect(problems(z.strictObject({ [name]: z.string() })).join()).toContain(name);
    });

    it('un nombre prohibido a cualquier profundidad', () => {
      const nested = z.strictObject({
        data: z.array(z.strictObject({ inner: z.strictObject({ userId: z.string() }) })),
      });
      expect(problems(nested).join()).toContain('data[].inner.userId');
      const union = z.union([
        z.strictObject({ code: z.string() }),
        z.strictObject({ id: z.string() }),
      ]);
      expect(problems(union).join()).toContain('id');
    });
  });

  it.each(['valid', 'identity', 'code', 'recoveryCode', 'currentPassword', 'branchCode', 'video'])(
    'no marca el nombre %s',
    (name) => {
      expect(problems(z.strictObject({ [name]: z.string() }))).toEqual([]);
    },
  );

  it('acepta un esquema vacío y una unión de objetos estrictos', () => {
    expect(problems(EMPTY_INPUT)).toEqual([]);
    expect(
      problems(
        z.union([z.strictObject({ code: z.string() }), z.strictObject({ other: z.string() })]),
      ),
    ).toEqual([]);
  });

  it('meta-test: todas las rutas @Self reales cumplen', async () => {
    const found = (await appRoutes()).flatMap((route) => {
      const access = readRouteAccess(route.handler, route.controller);
      return access?.kind === 'self'
        ? selfRouteProblems(route.path, access.schemas).map((p) => `${route.label}: ${p}`)
        : [];
    });
    expect(found).toEqual([]);
  });
});
