import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import type { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { RouteTarget } from './route-access.js';

export interface DeclaredRoute {
  method: string;
  // Tal como la declaran los decoradores, sin prefijo global: 'users/:id/password-reset'.
  path: string;
  // 'POST users/:id/password-reset': el nombre con el que se reporta la ruta.
  label: string;
  controller: RouteTarget;
  handler: RouteTarget;
}

function joinPath(...parts: string[]): string {
  return parts
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .join('/');
}

// Todas las rutas registradas, leídas de los controladores que NestJS descubrió.
export function listRoutes(discovery: DiscoveryService, scanner: MetadataScanner): DeclaredRoute[] {
  const routes: DeclaredRoute[] = [];
  for (const wrapper of discovery.getControllers()) {
    const controller = wrapper.metatype as (RouteTarget & { prototype: object }) | null | undefined;
    if (!controller) continue;
    const controllerPath = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
    const prototype = controller.prototype as Record<string, unknown>;

    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const path = joinPath(
        controllerPath,
        String(Reflect.getMetadata(PATH_METADATA, handler) ?? ''),
      );
      const verb = RequestMethod[method];
      routes.push({ method: verb, path, label: `${verb} ${path}`, controller, handler });
    }
  }
  return routes;
}
