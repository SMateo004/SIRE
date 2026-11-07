import { Global, Module } from '@nestjs/common';
import { PermissionService } from './internal/permission.service.js';

// ADR-006. Global: cualquier módulo puede comprobar un permiso sin importar este módulo.
@Global()
@Module({ providers: [PermissionService], exports: [PermissionService] })
export class AccessModule {}
