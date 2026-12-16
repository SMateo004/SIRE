import { Module } from '@nestjs/common';
import { AuditViewController } from './internal/audit-view.controller.js';

// Lectura de la auditoría para quien tiene auditoria.ver (OLEADA 3, ADR-033). Solo lee: la escritura
// sigue siendo de infra/audit, dentro de la transacción de cada cambio.
@Module({ controllers: [AuditViewController] })
export class AuditViewModule {}
