/* eslint-disable @typescript-eslint/unbound-method -- solo se leen los metadatos de los métodos */
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  EMPTY_INPUT,
  Public,
  readRouteAccess,
  RequirePermission,
  RouteAccessError,
  Self,
} from './route-access.js';

const schemas = { body: EMPTY_INPUT, query: z.strictObject({ page: z.string() }) };

class Handlers {
  @Public()
  open() {}

  @Self(schemas)
  own() {}

  @RequirePermission('usuario.gestionar')
  managed() {}

  @RequirePermission('stock.ver', { branchParam: 'branchId' })
  branch() {}

  nothing() {}

  @Public()
  @RequirePermission('usuario.gestionar')
  publicAndPermission() {}

  @Self(schemas)
  @RequirePermission('usuario.gestionar')
  selfAndPermission() {}
}

@Public()
class PublicClass {
  inherited() {}

  @Self(schemas)
  conflicting() {}
}

describe('readRouteAccess', () => {
  const read = (name: keyof Handlers) => readRouteAccess(Handlers.prototype[name], Handlers);

  it('reconoce @Public, @Self y @RequirePermission', () => {
    expect(read('open')).toEqual({ kind: 'public' });
    expect(read('own')).toEqual({ kind: 'self', schemas });
    expect(read('managed')).toEqual({ kind: 'permission', key: 'usuario.gestionar' });
    expect(read('branch')).toEqual({
      kind: 'permission',
      key: 'stock.ver',
      branchParam: 'branchId',
    });
  });

  it('sin declaración devuelve null', () => {
    expect(read('nothing')).toBeNull();
  });

  it('una declaración en la clase vale para sus métodos', () => {
    expect(readRouteAccess(PublicClass.prototype.inherited, PublicClass)).toEqual({
      kind: 'public',
    });
  });

  it('dos declaraciones en el método fallan y nombran la ruta', () => {
    expect(() => read('publicAndPermission')).toThrow(RouteAccessError);
    expect(() => read('publicAndPermission')).toThrow(/Handlers\.publicAndPermission/);
    expect(() => read('selfAndPermission')).toThrow(RouteAccessError);
  });

  it('una declaración en la clase y otra en el método también fallan', () => {
    expect(() => readRouteAccess(PublicClass.prototype.conflicting, PublicClass)).toThrow(
      RouteAccessError,
    );
  });
});
