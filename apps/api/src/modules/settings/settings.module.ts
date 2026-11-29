import { Module } from '@nestjs/common';
import { SettingsController } from './internal/settings.controller.js';
import { SettingsService } from './internal/settings.service.js';

// Configuración de la organización: impuestos y tipo de cambio (CLAUDE.md §3 y §5).
@Module({ controllers: [SettingsController], providers: [SettingsService] })
export class SettingsModule {}
