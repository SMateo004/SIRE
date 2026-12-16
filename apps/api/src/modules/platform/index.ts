// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { PlatformModule } from './platform.module.js';
export {
  createAdminUser,
  ensureCentralBranch,
  insertOrganization,
  SlugTakenError,
} from './internal/create-organization.js';
