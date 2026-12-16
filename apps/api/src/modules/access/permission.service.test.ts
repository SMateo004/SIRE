import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Database } from '@sisrep/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionService } from './internal/permission.service.js';

const ORG_BRANCHES = ['sc1', 'sc2'];

interface Row {
  key: string;
  branchId: string | null;
  organizationBranchIds: string[];
}
const orgRow = (key: string): Row => ({ key, branchId: null, organizationBranchIds: ORG_BRANCHES });
const branchRow = (key: string, branchId: string): Row => ({
  key,
  branchId,
  organizationBranchIds: ORG_BRANCHES,
});

describe('PermissionService', () => {
  let rows: Row[];
  const select = vi.fn();
  const service = new PermissionService({ select } as unknown as Database);
  const subject = () => ({ id: 'user-1', organizationId: 'org-1' });

  beforeEach(() => {
    rows = [];
    select.mockReset();
    const chain = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => Promise.resolve(rows),
    };
    select.mockReturnValue(chain);
  });

  describe('B6-08: permisos efectivos', () => {
    it('hace una sola consulta aunque se comprueben varios permisos y sucursales', async () => {
      rows = [orgRow('usuario.gestionar'), branchRow('stock.ver', 'sc1')];
      const account = subject();
      await service.has(account, 'usuario.gestionar');
      await service.has(account, 'stock.ver', 'sc1');
      await service.has(account, 'stock.ver', 'sc2');
      await service.has(account, 'venta.crear', 'sc1');
      expect(select).toHaveBeenCalledTimes(1);
    });

    it('tampoco repite la consulta con comprobaciones simultáneas', async () => {
      const account = subject();
      await Promise.all([service.has(account, 'stock.ver'), service.has(account, 'venta.crear')]);
      expect(select).toHaveBeenCalledTimes(1);
    });

    it('otra petición, con otro objeto de cuenta, vuelve a consultar', async () => {
      await service.has(subject(), 'stock.ver');
      await service.has(subject(), 'stock.ver');
      expect(select).toHaveBeenCalledTimes(2);
    });

    it('un rol de organización vale sin sucursal y en cualquier sucursal propia', async () => {
      rows = [orgRow('stock.ver')];
      const account = subject();
      await expect(service.has(account, 'stock.ver')).resolves.toBe(true);
      await expect(service.has(account, 'stock.ver', 'sc2')).resolves.toBe(true);
    });

    it('un rol de organización no alcanza a una sucursal de otra organización', async () => {
      rows = [orgRow('stock.ver')];
      await expect(service.has(subject(), 'stock.ver', 'sucursal-ajena')).resolves.toBe(false);
    });

    it('un rol de sucursal solo vale en esa sucursal y no sin sucursal', async () => {
      rows = [branchRow('stock.ver', 'sc1')];
      const account = subject();
      await expect(service.has(account, 'stock.ver', 'sc1')).resolves.toBe(true);
      await expect(service.has(account, 'stock.ver', 'sc2')).resolves.toBe(false);
      await expect(service.has(account, 'stock.ver')).resolves.toBe(false);
    });
  });

  describe('B6-09: requireInBranch', () => {
    const auth = () => ({ account: subject() });

    it('permiso de sucursal presente: no lanza', async () => {
      rows = [branchRow('stock.ver', 'sc1')];
      await expect(service.requireInBranch(auth(), 'stock.ver', 'sc1')).resolves.toBeUndefined();
    });

    it('sin el permiso en esa sucursal: 404', async () => {
      rows = [branchRow('stock.ver', 'sc1')];
      await expect(service.requireInBranch(auth(), 'stock.ver', 'sc2')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('una sucursal de otra organización: 404 también para un rol de organización', async () => {
      rows = [orgRow('stock.ver')];
      await expect(service.requireInBranch(auth(), 'stock.ver', 'sucursal-ajena')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('sin un permiso de organización: 403', async () => {
      rows = [branchRow('usuario.gestionar', 'sc1')];
      await expect(service.requireInBranch(auth(), 'usuario.gestionar', 'sc1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('con un permiso de organización: no lanza', async () => {
      rows = [orgRow('usuario.gestionar')];
      await expect(
        service.requireInBranch(auth(), 'usuario.gestionar', 'sc1'),
      ).resolves.toBeUndefined();
    });
  });

  describe('lo que no se concede (OLEADA 5)', () => {
    it('un permiso que la cuenta no tiene da false, con y sin sucursal', async () => {
      rows = [orgRow('usuario.gestionar'), branchRow('stock.ver', 'sc1')];
      const account = subject();
      expect(await service.has(account, 'venta.crear')).toBe(false);
      expect(await service.has(account, 'venta.crear', 'sc1')).toBe(false);
      expect(await service.has(account, 'stock.ver', 'sc2')).toBe(false);
      expect(await service.has(account, 'stock.ver')).toBe(false);
    });
  });
});
