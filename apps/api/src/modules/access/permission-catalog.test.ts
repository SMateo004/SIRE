import { ACCESS_SCOPES, PERMISSIONS } from '@sisrep/shared';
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
