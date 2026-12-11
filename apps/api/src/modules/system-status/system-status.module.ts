import { Module } from '@nestjs/common';
import { SystemStatusController } from './internal/system-status.controller.js';
import { SystemStatusService } from './internal/system-status.service.js';

// «Estado del sistema» para el ADMIN (Oleada 5): edad del último respaldo, resultado de la última
// verificación semanal y errores recientes. Solo lee archivos de la carpeta de respaldos y de logs que
// la API ya conoce por configuración; no devuelve rutas, nombres de archivo ni textos de los logs.
@Module({ controllers: [SystemStatusController], providers: [SystemStatusService] })
export class SystemStatusModule {}
