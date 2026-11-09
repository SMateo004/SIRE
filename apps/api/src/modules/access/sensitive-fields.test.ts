/* eslint-disable @typescript-eslint/unbound-method -- solo se leen los metadatos de los métodos */
import 'reflect-metadata';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { readSensitiveFields, SensitiveFields } from '../../infra/http/index.js';
import type { PermissionService } from './internal/permission.service.js';
import { SensitiveFieldsInterceptor } from './internal/sensitive-fields.interceptor.js';

class Routes {
  @SensitiveFields('producto.ver_costo', ['cost', 'avgCost'])
  @SensitiveFields('margen.ver', ['margin'])
  both() {}

  plain() {}
}

const account = { id: 'user-1', organizationId: 'org-1' };

async function run(name: keyof Routes, body: unknown, granted: string[], auth: object | null) {
  const has = vi.fn((_subject: unknown, key: string) => Promise.resolve(granted.includes(key)));
  const interceptor = new SensitiveFieldsInterceptor({ has } as unknown as PermissionService);
  const context = {
    getHandler: () => Routes.prototype[name],
    switchToHttp: () => ({ getRequest: () => (auth ? { auth } : {}) }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(body) };
  return { output: await lastValueFrom(interceptor.intercept(context, next)), has };
}

const sample = () => ({
  name: 'Filtro',
  cost: '10.00',
  margin: '0.20',
  lines: [{ sku: 'A', avgCost: '9.50', detail: { margin: '0.10', note: 'x' } }],
});

describe('@SensitiveFields', () => {
  it('acumula las reglas de una ruta', () => {
    expect(readSensitiveFields(Routes.prototype.both)).toEqual(
      expect.arrayContaining([
        { permission: 'producto.ver_costo', fields: ['cost', 'avgCost'] },
        { permission: 'margen.ver', fields: ['margin'] },
      ]),
    );
    expect(readSensitiveFields(Routes.prototype.plain)).toEqual([]);
  });
});

describe('SensitiveFieldsInterceptor', () => {
  const auth = { account };

  it('sin los permisos, los campos no viajan: tampoco como nulos, a cualquier profundidad', async () => {
    const { output } = await run('both', sample(), [], auth);
    expect(output).toEqual({
      name: 'Filtro',
      lines: [{ sku: 'A', detail: { note: 'x' } }],
    });
    expect(JSON.stringify(output)).not.toMatch(/cost|margin/i);
  });

  it('cada regla depende de su permiso', async () => {
    const { output } = await run('both', sample(), ['margen.ver'], auth);
    expect(output).toMatchObject({ margin: '0.20' });
    expect(output).not.toHaveProperty('cost');
  });

  it('con todos los permisos, la respuesta queda igual', async () => {
    const { output } = await run('both', sample(), ['producto.ver_costo', 'margen.ver'], auth);
    expect(output).toEqual(sample());
  });

  it('evalúa los permisos a nivel de organización', async () => {
    const { has } = await run('both', sample(), [], auth);
    expect(has).toHaveBeenCalledWith(account, 'producto.ver_costo');
  });

  it('sin sesión también los quita', async () => {
    const { output } = await run('both', sample(), ['producto.ver_costo', 'margen.ver'], null);
    expect(JSON.stringify(output)).not.toMatch(/cost|margin/i);
  });

  it('no altera fechas ni cuerpos vacíos', async () => {
    const at = new Date('2026-11-08T00:00:00Z');
    expect((await run('both', { at, cost: 1 }, [], auth)).output).toEqual({ at });
    expect((await run('both', undefined, [], auth)).output).toBeUndefined();
  });

  it('una ruta sin reglas no consulta permisos', async () => {
    const { output, has } = await run('plain', sample(), [], auth);
    expect(output).toEqual(sample());
    expect(has).not.toHaveBeenCalled();
  });
});
