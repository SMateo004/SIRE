import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR, DiscoveryModule } from '@nestjs/core';
import { PermissionService } from './internal/permission.service.js';
import { RouteAccessCheck } from './internal/route-access-check.js';
import { SensitiveFieldsInterceptor } from './internal/sensitive-fields.interceptor.js';

// ADR-006. Global: cualquier módulo puede comprobar un permiso sin importar este módulo.
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    PermissionService,
    RouteAccessCheck,
    { provide: APP_INTERCEPTOR, useClass: SensitiveFieldsInterceptor },
  ],
  exports: [PermissionService],
})
export class AccessModule {}
