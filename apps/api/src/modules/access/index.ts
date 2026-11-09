// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { AccessModule } from './access.module.js';
export { type PermissionSubject, PermissionService } from './internal/permission.service.js';
