import { RequestMethod } from '@nestjs/common';
import type { RouteInfo } from '@nestjs/common/interfaces/index.js';

export const GLOBAL_PREFIX = 'api/v1';

// Rutas fuera de /api/v1: los chequeos de salud (los usa la infraestructura) y la documentación.
export const UNPREFIXED_ROUTES: RouteInfo[] = [
  { path: 'health/live', method: RequestMethod.GET },
  { path: 'health/ready', method: RequestMethod.GET },
  { path: 'api/docs', method: RequestMethod.GET },
];

const unprefixed = new Set(UNPREFIXED_ROUTES.map((r) => `/${r.path}`));

// Ruta pública final de un endpoint, tal como la sirve Fastify.
export function routePath(path: string): string {
  return unprefixed.has(path) ? path : `/${GLOBAL_PREFIX}${path}`;
}
