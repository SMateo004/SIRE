// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { SettingsModule } from './settings.module.js';
export { type SettingsActor, SettingsService } from './internal/settings.service.js';
