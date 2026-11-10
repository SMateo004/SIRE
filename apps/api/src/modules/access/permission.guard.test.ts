/* eslint-disable @typescript-eslint/unbound-method -- solo se leen los metadatos de los métodos */
import 'reflect-metadata';
import {
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INPUT, Public, RequirePermission, Self } from '../../infra/http/index.js';
import { PermissionGuard } from './internal/permission.guard.js';
import type { PermissionService } from './internal/permission.service.js';

class Routes {
  @Public()
  open() {}

  @Self({ body: EMPTY_INPUT, query: EMPTY_INPUT })
  own() {}

  @RequirePermission('usuario.gestionar')
  organizationKey() {}

  @RequirePermission('stock.ver')
  branchKey() {}

  @RequirePermission('stock.ver', { branchParam: 'branchId' })
  branchFromPath() {}

  undeclared() {}
}

const account = { id: 'user-1', organizationId: 'org-1' };

function contextFor(name: keyof Routes, request: object): ExecutionContext {
  return {
    getHandler: () => Routes.prototype[name],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('PermissionGuard', () => {
  const permissions = { has: vi.fn(), requireInBranch: vi.fn() };
  const guard = new PermissionGuard(permissions as unknown as PermissionService);
  const authed = (branchId: string | null = null) => ({
    auth: { account, branchId },
    body: undefined,
    query: {},
    params: {},
  });

  beforeEach(() => {
    permissions.has.mockReset();
    permissions.requireInBranch.mockReset();
  });

  it('@Public pasa sin sesión ni permisos', async () => {
    await expect(guard.canActivate(contextFor('open', {}))).resolves.toBe(true);
    expect(permissions.has).not.toHaveBeenCalled();
  });

  it('una ruta no pública sin sesión da 401, aunque cambie el orden de los guards', async () => {
    await expect(guard.canActivate(contextFor('own', {}))).rejects.toThrow(UnauthorizedException);
    await expect(guard.canActivate(contextFor('organizationKey', {}))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('una ruta sin declaración se deniega', async () => {
    await expect(guard.canActivate(contextFor('undeclared', authed()))).rejects.toThrow(
      ForbiddenException,
    );
    expect(permissions.has).not.toHaveBeenCalled();
  });

  it('@Self exige sesión pero no consulta permisos', async () => {
    await expect(guard.canActivate(contextFor('own', authed()))).resolves.toBe(true);
    expect(permissions.has).not.toHaveBeenCalled();
  });

  it('un permiso de organización se evalúa sin sucursal, aunque haya una activa', async () => {
    permissions.has.mockResolvedValue(true);
    await expect(guard.canActivate(contextFor('organizationKey', authed('sc1')))).resolves.toBe(
      true,
    );
    expect(permissions.has).toHaveBeenCalledWith(account, 'usuario.gestionar', null);
  });

  it('un permiso de sucursal sin parámetro se evalúa contra la sucursal activa', async () => {
    permissions.has.mockResolvedValue(true);
    await expect(guard.canActivate(contextFor('branchKey', authed('sc1')))).resolves.toBe(true);
    expect(permissions.has).toHaveBeenCalledWith(account, 'stock.ver', 'sc1');
  });

  it('con branchParam evalúa la sucursal de la URL, no la activa', async () => {
    const request = { ...authed('sc1'), params: { branchId: 'sc2' } };
    await expect(guard.canActivate(contextFor('branchFromPath', request))).resolves.toBe(true);
    expect(permissions.requireInBranch).toHaveBeenCalledWith(request.auth, 'stock.ver', 'sc2');
    expect(permissions.has).not.toHaveBeenCalled();
  });

  it('con branchParam, si el servicio rechaza, la ruta no pasa', async () => {
    permissions.requireInBranch.mockRejectedValue(new NotFoundException());
    const request = { ...authed('sc1'), params: { branchId: 'sc2' } };
    await expect(guard.canActivate(contextFor('branchFromPath', request))).rejects.toThrow(
      NotFoundException,
    );
  });

  it('con branchParam y sin ese parámetro en la URL da 404', async () => {
    await expect(guard.canActivate(contextFor('branchFromPath', authed('sc1')))).rejects.toThrow(
      NotFoundException,
    );
    expect(permissions.requireInBranch).not.toHaveBeenCalled();
  });

  it('sin el permiso da 403', async () => {
    permissions.has.mockResolvedValue(false);
    await expect(guard.canActivate(contextFor('organizationKey', authed()))).rejects.toThrow(
      ForbiddenException,
    );
    await expect(guard.canActivate(contextFor('branchKey', authed('sc1')))).rejects.toThrow(
      ForbiddenException,
    );
  });
});
