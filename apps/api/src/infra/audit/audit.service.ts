import { Global, Injectable, Module } from '@nestjs/common';
import type { Transaction } from '@sisrep/db';
import { requestContext } from '../http/index.js';
import { AuditReader } from './audit-reader.js';
import { type AuditContext, type AuditEventInput, recordAuditEvent } from './record.js';

export class MissingAuditContextError extends Error {
  override readonly name = 'MissingAuditContextError';
}

// Los datos de quién actúa que la autenticación todavía no puso en el contexto (antes de 0B.3, o
// en el login, donde el actor se conoce recién al verificar la contraseña).
export type AuditContextOverrides = Partial<
  Pick<AuditContext, 'organizationId' | 'actorUserId' | 'branchId'>
>;

@Injectable()
export class AuditService {
  // Toma el contexto de la petición en curso. Sin petición o sin organización lanza: un evento
  // con contexto inventado es peor que un error.
  async record(
    tx: Transaction,
    event: AuditEventInput,
    overrides: AuditContextOverrides = {},
  ): Promise<void> {
    const store = requestContext.current();
    if (!store) {
      throw new MissingAuditContextError(
        'AuditService.record fuera de una petición: los comandos usan systemAuditContext',
      );
    }
    const organizationId = overrides.organizationId ?? store.organizationId;
    if (!organizationId) {
      throw new MissingAuditContextError('Falta la organización en el contexto de auditoría');
    }
    await recordAuditEvent(tx, event, {
      organizationId,
      actorUserId: overrides.actorUserId ?? store.actorUserId ?? null,
      branchId: overrides.branchId ?? store.branchId ?? null,
      requestId: store.requestId,
      ip: store.ip,
      userAgent: store.userAgent,
    });
  }
}

@Global()
@Module({ providers: [AuditService, AuditReader], exports: [AuditService, AuditReader] })
export class AuditModule {}
