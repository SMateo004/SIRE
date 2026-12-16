import { AsyncLocalStorage } from 'node:async_hooks';

// Datos de la petición en curso, disponibles en cualquier punto del manejo sin pasarlos a mano.
// requestId, ip y userAgent los fija el hook onRequest (configureApp); organizationId, actorUserId
// y branchId los completa la autenticación (0B.3).
export interface RequestContextStore {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  organizationId?: string;
  actorUserId?: string;
  branchId?: string;
  // Admin de plataforma que está detrás de la petición (ADR-039): propio o en sesión de soporte.
  platformAdminId?: string;
}

const storage = new AsyncLocalStorage<RequestContextStore>();

export const requestContext = {
  run<T>(store: RequestContextStore, fn: () => T): T {
    return storage.run(store, fn);
  },
  // undefined fuera de una petición HTTP (comandos de servidor, tests unitarios).
  current(): RequestContextStore | undefined {
    return storage.getStore();
  },
};
