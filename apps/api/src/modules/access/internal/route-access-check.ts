import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import {
  type DeclaredRoute,
  listRoutes,
  readRouteAccess,
  RouteAccessError,
} from '../../../infra/http/index.js';

function problemOf(route: DeclaredRoute): string | null {
  try {
    return readRouteAccess(route.handler, route.controller)
      ? null
      : `${route.label}: no declara @Public, @Self, @RequirePermission ni una ruta de plataforma`;
  } catch (error) {
    if (error instanceof RouteAccessError) return `${route.label}: ${error.message}`;
    throw error;
  }
}

// ADR-006 §4: una ruta sin declaración impide arrancar la API, y el error dice cuál es.
@Injectable()
export class RouteAccessCheck implements OnModuleInit {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
  ) {}

  onModuleInit(): void {
    const problems = listRoutes(this.discovery, this.scanner)
      .map(problemOf)
      .filter((problem) => problem !== null);
    if (problems.length > 0) {
      throw new RouteAccessError(
        `Rutas sin una declaración de acceso válida:\n${problems.join('\n')}`,
      );
    }
  }
}
