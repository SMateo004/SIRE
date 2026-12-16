import {
  branchesResponse,
  createdStoreResponse,
  platformAuditResponse,
  platformMeResponse,
  storesResponse,
  supportResponse,
} from '@sisrep/shared';
import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

// Zona de plataforma (ADR-039). De un cambio no se usa la respuesta: la pantalla vuelve a leer.

const enc = encodeURIComponent;
const post = (path: string, body: unknown) =>
  authedRequest(path, { method: 'POST', body, schema: z.unknown() });
const patch = (path: string, body: unknown) =>
  authedRequest(path, { method: 'PATCH', body, schema: z.unknown() });
const storePath = (id: string) => `/plataforma/tiendas/${enc(id)}`;

export const fetchPlatformMe = () =>
  authedRequest('/plataforma/auth/me', { schema: platformMeResponse });
export const fetchStores = () => authedRequest('/plataforma/tiendas', { schema: storesResponse });

export const createStore = (body: {
  name: string;
  slug: string;
  centralBranchName?: string;
  admin: { username: string; fullName: string };
}) => authedRequest('/plataforma/tiendas', { method: 'POST', body, schema: createdStoreResponse });

export const updateStore = (
  id: string,
  body: { name: string; slug: string; businessType: string },
) => patch(storePath(id), body);
export const setStoreStatus = (id: string, action: 'suspend' | 'reactivate', reason: string) =>
  post(`${storePath(id)}/${action}`, { reason });

export const fetchBranches = (storeId: string) =>
  authedRequest(`${storePath(storeId)}/sucursales`, { schema: branchesResponse });
export const createBranch = (storeId: string, body: { code: string; name: string }) =>
  post(`${storePath(storeId)}/sucursales`, body);
export const updateBranch = (storeId: string, id: string, body: { code: string; name: string }) =>
  patch(`${storePath(storeId)}/sucursales/${enc(id)}`, body);
export const setBranchActive = (
  storeId: string,
  id: string,
  action: 'deactivate' | 'reactivate',
  reason: string,
) => post(`${storePath(storeId)}/sucursales/${enc(id)}/${action}`, { reason });

export const enterSupport = (storeId: string, reason: string) =>
  authedRequest(`${storePath(storeId)}/soporte`, {
    method: 'POST',
    body: { reason },
    schema: supportResponse,
  });

export const fetchPlatformAudit = (cursor?: string) =>
  authedRequest(`/plataforma/auditoria${cursor ? `?cursor=${enc(cursor)}` : ''}`, {
    schema: platformAuditResponse,
  });
