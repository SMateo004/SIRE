// producto.ver del Vendedor (2026-11-19), contra la API real y el seed. Un rol de sucursal no otorga
// permisos de organización (ADR-006 §4): Vendedor y Almacenista reciben producto.ver (y el Vendedor,
// cliente.gestionar) por roles de organización que los acompañan, y conservan su sucursal activa.
import { DEFAULT_ROLE_PERMISSIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { DEV_SEED } from '../../cli/seed-dev.js';
import { createUser } from '../../cli/create-user-core.js';
import { DATABASE } from '../../infra/database/index.js';
import { useIdorFixture } from '../../testing/idor-fixture.js';

const ORG = DEV_SEED.organization.id;
const SC1 = DEV_SEED.branches.find((b) => b.code === 'SC1')!;
const CEN = DEV_SEED.branches.find((b) => b.code === 'CEN')!;
const [, seller, warehouse] = DEV_SEED.users;

interface Me {
  activeBranchId: string | null;
  accessibleBranchIds: string[];
}

describe('permisos de organización de Vendedor y Almacenista', () => {
  const f = useIdorFixture();
  let productId: string;

  it('prepara un producto con precio', async () => {
    const admin = await f.adminToken();
    const [row] = await f.q<{ id: string }>(
      "insert into product (organization_id, sku, name) values ($1, 'ROL-1', 'Filtro del rol') returning id",
      [ORG],
    );
    productId = row!.id;
    const priced = await f.request('POST', `/api/v1/productos/${productId}/precio`, admin, {
      price: '10',
    });
    expect(priced.statusCode).toBe(201);
  });

  it('el Vendedor del seed ve el catálogo y conserva su única sucursal activa', async () => {
    const token = (await f.login(seller.username)).token;
    const me = (await f.request('GET', '/api/v1/auth/me', token)).json<Me>();
    expect(me).toMatchObject({ activeBranchId: SC1.id, accessibleBranchIds: [SC1.id] });
    const res = await f.request('GET', `/api/v1/productos/${productId}/precios`, token);
    expect(res.statusCode).toBe(200);
  });

  it('el Almacenista del seed también, en su sucursal', async () => {
    const token = (await f.login(warehouse.username)).token;
    const me = (await f.request('GET', '/api/v1/auth/me', token)).json<Me>();
    expect(me).toMatchObject({ activeBranchId: CEN.id, accessibleBranchIds: [CEN.id] });
    expect(
      (await f.request('GET', `/api/v1/productos/${productId}/precios`, token)).statusCode,
    ).toBe(200);
  });

  it('los roles de sucursal no traen permisos de organización; los de organización los dan', async () => {
    const rows = await f.q<{ name: string; scope: string; permission_key: string }>(
      `select r.name, r.scope, rp.permission_key from role r
         join role_permission rp on rp.role_id = r.id
        where r.organization_id = $1 and r.provisional
        order by r.name, rp.permission_key`,
      [ORG],
    );
    const keysOf = (name: string) =>
      rows.filter((r) => r.name === name).map((r) => r.permission_key);
    expect(keysOf('Vendedor')).not.toContain('producto.ver');
    expect(keysOf('Vendedor')).not.toContain('cliente.gestionar');
    expect(keysOf('Consulta de catálogo')).toEqual([...DEFAULT_ROLE_PERMISSIONS.catalogViewer]);
    expect(keysOf('Clientes')).toEqual([...DEFAULT_ROLE_PERMISSIONS.customers]);
  });

  it('un rol de organización sin permisos de sucursal no abre sucursales', async () => {
    const [catalogRole] = await f.q<{ id: string }>(
      "select id from role where organization_id = $1 and name = 'Consulta de catálogo'",
      [ORG],
    );
    const user = await f.createUser(catalogRole!.id, null);
    const me = (
      await f.request('GET', '/api/v1/auth/me', (await f.login(user.username)).token)
    ).json<Me>();
    expect(me).toEqual(expect.objectContaining({ activeBranchId: null, accessibleBranchIds: [] }));
  });

  it('create-user con el rol Vendedor asigna también Consulta de catálogo y Clientes', async () => {
    const created = await createUser(f.app.get(DATABASE), {
      organization: DEV_SEED.organization.slug,
      username: 'vendedor-cli',
      fullName: 'Vendedor por CLI',
      role: 'Vendedor',
      branch: 'SC1',
    });
    const roles = await f.q<{ name: string; branch_id: string | null }>(
      `select r.name, a.branch_id from user_role_assignment a join role r on r.id = a.role_id
        where a.user_id = $1 order by r.name`,
      [created.userId],
    );
    expect(roles).toEqual([
      { name: 'Clientes', branch_id: null },
      { name: 'Consulta de catálogo', branch_id: null },
      { name: 'Vendedor', branch_id: SC1.id },
    ]);
    const audit = await f.q<{ n: string }>(
      "select count(*)::text as n from audit_event where entity_id = $1 and action = 'role.assigned'",
      [created.userId],
    );
    expect(audit[0]!.n).toBe('3');
  });
});
