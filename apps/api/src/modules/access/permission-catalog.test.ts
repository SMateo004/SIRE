import { ACCESS_SCOPES, DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';

// B6-01 (ADR-006 §5): el guard decide organización o sucursal con la columna scope del catálogo.
function keysWithoutScope(catalog: readonly { key: string; scope?: unknown }[]): string[] {
  return catalog
    .filter((p) => !(ACCESS_SCOPES as readonly unknown[]).includes(p.scope))
    .map((p) => p.key);
}

describe('catálogo de permisos', () => {
  it('toda clave declara un alcance válido', () => {
    expect(keysWithoutScope(PERMISSIONS)).toEqual([]);
  });

  it('el chequeo detecta una clave sin alcance o con uno desconocido', () => {
    expect(
      keysWithoutScope([
        ...PERMISSIONS,
        { key: 'prueba.sin_alcance' },
        { key: 'prueba.alcance_raro', scope: 'GLOBAL' },
      ]),
    ).toEqual(['prueba.sin_alcance', 'prueba.alcance_raro']);
  });

  it('las claves no se repiten', () => {
    expect(new Set(PERMISSIONS.map((p) => p.key)).size).toBe(PERMISSIONS.length);
  });
});

// B6-21: la tabla que aprobó el dueño. Cambiarla es una decisión, no un ajuste de este test.
describe('roles provisionales', () => {
  it('Vendedor y Almacenista tienen exactamente los permisos aprobados', () => {
    expect([...DEFAULT_ROLE_PERMISSIONS.seller].sort()).toEqual([
      'cliente.gestionar',
      'producto.ver',
      'stock.ver',
      'stock.ver_otras_sucursales',
      'venta.crear',
    ]);
    expect([...DEFAULT_ROLE_PERMISSIONS.warehouse].sort()).toEqual([
      'compra.recepcionar',
      'producto.ver',
      'stock.reubicar',
      'stock.ver',
      'stock.ver_otras_sucursales',
    ]);
  });

  it('ninguno opera transferencias', () => {
    expect(
      Object.values(DEFAULT_ROLE_PERMISSIONS)
        .flat()
        .filter((key) => key.startsWith('transferencia.')),
    ).toEqual([]);
  });

  it('ninguno ve costos ni márgenes', () => {
    const restricted = ['producto.ver_costo', 'margen.ver', 'compra.registrar_costo'];
    expect(
      Object.values(DEFAULT_ROLE_PERMISSIONS)
        .flat()
        .filter((key) => restricted.includes(key)),
    ).toEqual([]);
  });
});
