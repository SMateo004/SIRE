import { SetMetadata } from '@nestjs/common';
import type { PermissionKey, TokenScope } from '@sisrep/shared';
import { z } from 'zod';

// Metadatos que leen los guards globales. Viven en infra para que la infraestructura (health,
// OpenAPI) pueda marcar sus rutas sin depender de un módulo de negocio.
//
// ADR-006 §4: cada ruta declara exactamente una de estas tres opciones. Si no declara ninguna, la
// API no arranca.

export const PUBLIC_ROUTE = 'sisrep:public-route';
export const SELF_ROUTE = 'sisrep:self-route';
export const REQUIRED_PERMISSION = 'sisrep:required-permission';
export const ALLOWED_SCOPES = 'sisrep:allowed-scopes';

// La ruta no exige token (health, documentación, login, refresh).
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

// Entrada vacía de una ruta @Self: igual se valida, para rechazar cualquier campo que llegue.
export const EMPTY_INPUT = z.strictObject({});

export interface SelfSchemas {
  body: z.ZodType;
  query: z.ZodType;
}

export const NO_INPUT: SelfSchemas = { body: EMPTY_INPUT, query: EMPTY_INPUT };

// Ruta de la plataforma (ADR-039): solo vale un token de plataforma, nunca uno de tienda. `stepUp`
// exige además un TOTP reciente para todo lo que no sea lectura.
export const PLATFORM_ROUTE = 'sisrep:platform-route';
export interface PlatformRouteOptions {
  scopes: readonly TokenScope[];
  stepUp: boolean;
}
// Gestión: sesión completa y paso reciente para cambiar algo.
export const PlatformRoute = () =>
  SetMetadata(PLATFORM_ROUTE, { scopes: ['full'], stepUp: true } satisfies PlatformRouteOptions);
// La cuenta propia del admin de plataforma: los alcances se declaran uno por uno.
export const PlatformSelf = (...scopes: TokenScope[]) =>
  SetMetadata(PLATFORM_ROUTE, { scopes, stepUp: false } satisfies PlatformRouteOptions);

// Una ruta @Self que también puede usar una sesión de soporte (por defecto, ninguna).
export const SUPPORT_ALLOWED = 'sisrep:support-allowed';
export const SupportAllowed = () => SetMetadata(SUPPORT_ALLOWED, true);

// La ruta actúa solo sobre la cuenta del token: exige sesión, no permiso, y @AllowScopes se sigue
// comprobando. Los dos esquemas son obligatorios y estrictos: así no puede llegar un id ajeno.
export const Self = (schemas: SelfSchemas) => SetMetadata(SELF_ROUTE, schemas);

export interface PermissionOptions {
  // Parámetro de ruta con la sucursal del recurso; sin él, un permiso de sucursal usa la activa.
  branchParam?: string;
}

export interface PermissionRequirement extends PermissionOptions {
  key: PermissionKey;
}

export const RequirePermission = (key: PermissionKey, options: PermissionOptions = {}) =>
  SetMetadata(REQUIRED_PERMISSION, { key, ...options } satisfies PermissionRequirement);

// Alcances del token que la ruta acepta. Sin el decorador, solo `full` (ADR-005 §1).
export const AllowScopes = (...scopes: TokenScope[]) => SetMetadata(ALLOWED_SCOPES, scopes);

// ADR-006 §4: campos de la respuesta que solo viajan con el permiso. Se acumulan: una ruta puede
// declarar una regla por permiso.
export const SENSITIVE_FIELDS = 'sisrep:sensitive-fields';
// compra.registrar_costo solo abre los costos de la propia compra (CLAUDE.md §4): se declara junto a
// producto.ver_costo en las rutas de compras y en ninguna otra.
export type SensitivePermission = Extract<
  PermissionKey,
  'producto.ver_costo' | 'margen.ver' | 'compra.registrar_costo'
>;

export interface SensitiveFieldRule {
  /** Con una lista, alcanza con cualquiera de esos permisos. */
  permission: SensitivePermission | readonly SensitivePermission[];
  fields: readonly string[];
}

export function readSensitiveFields(handler: object): readonly SensitiveFieldRule[] {
  return (Reflect.getMetadata(SENSITIVE_FIELDS, handler) ?? []) as SensitiveFieldRule[];
}

export const SensitiveFields =
  (
    permission: SensitivePermission | readonly SensitivePermission[],
    fields: readonly string[],
  ): MethodDecorator =>
  (_target, _key, descriptor) => {
    const handler = descriptor.value as object;
    const rule: SensitiveFieldRule = { permission, fields };
    Reflect.defineMetadata(SENSITIVE_FIELDS, [...readSensitiveFields(handler), rule], handler);
  };

export type RouteAccess =
  | { kind: 'public' }
  | { kind: 'platform' }
  | { kind: 'self'; schemas: SelfSchemas }
  | ({ kind: 'permission' } & PermissionRequirement);

export type RouteTarget = object & { name: string };

export class RouteAccessError extends Error {
  override readonly name = 'RouteAccessError';
}

function declaredOn(target: object): RouteAccess[] {
  const found: RouteAccess[] = [];
  if (Reflect.getMetadata(PUBLIC_ROUTE, target)) found.push({ kind: 'public' });
  if (Reflect.getMetadata(PLATFORM_ROUTE, target)) found.push({ kind: 'platform' });
  const schemas = Reflect.getMetadata(SELF_ROUTE, target) as SelfSchemas | undefined;
  if (schemas) found.push({ kind: 'self', schemas });
  const requirement = Reflect.getMetadata(REQUIRED_PERMISSION, target) as
    PermissionRequirement | undefined;
  if (requirement) found.push({ kind: 'permission', ...requirement });
  return found;
}

// La declaración de una ruta, sumando método y clase. null si no declara ninguna.
export function readRouteAccess(handler: RouteTarget, controller: RouteTarget): RouteAccess | null {
  const found = [...declaredOn(handler), ...declaredOn(controller)];
  if (found.length > 1) {
    throw new RouteAccessError(
      `${controller.name}.${handler.name} declara ${found.length} opciones de acceso (${found
        .map((access) => access.kind)
        .join(', ')}); debe declarar exactamente una.`,
    );
  }
  return found[0] ?? null;
}
