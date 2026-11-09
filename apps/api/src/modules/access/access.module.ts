import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { PermissionService } from './internal/permission.service.js';
import { RouteAccessCheck } from './internal/route-access-check.js';

// ADR-006. Global: cualquier módulo puede comprobar un permiso sin importar este módulo.
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [PermissionService, RouteAccessCheck],
  exports: [PermissionService],
})
export class AccessModule {}
