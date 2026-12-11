import { z } from 'zod';
import { importContentType } from '../counter/rules';
import { authedRequest } from '../session/authed-request';

// Importador (POST/GET /importaciones…). El archivo viaja como cuerpo crudo; el resto es JSON.

const named = z.array(z.object({ name: z.string(), rows: z.number() }));
const applied = z.object({
  createdProducts: z.number(),
  skippedRows: z.number(),
  units: z.number(),
  movements: z.number(),
});
const batchHeader = z.object({
  id: z.string(),
  branchId: z.string(),
  fileName: z.string(),
  format: z.string(),
  status: z.enum(['VALIDATED', 'WITH_ERRORS', 'APPLIED', 'REVERTED']),
  rowCount: z.number(),
  errorCount: z.number(),
  warningCount: z.number(),
  newBrands: named,
  newCategories: named,
  newLocations: named,
  // Vehículos de la hoja Compatibilidad que se crearían (PD-14).
  newVehicles: named,
  acceptedLocations: z.array(z.string()),
  createdAt: z.string(),
  appliedAt: z.string().nullable(),
  appliedSummary: applied.nullable(),
  revertedAt: z.string().nullable(),
  revertReason: z.string().nullable(),
});
const batchDetail = batchHeader.extend({
  summary: z.object({
    newProducts: z.number(),
    existingProducts: z.number(),
    units: z.number(),
    totalCost: z.string().optional(),
    canApply: z.boolean(),
  }),
});
// Aplicación en segundo plano (MW-20): POST /aplicar responde 202 con el trabajo.
// Trabajo del lote en segundo plano: aplicar (MW-20) o revertir (MW-21). Cada uno con su conteo.
const jobBase = z.object({
  id: z.string(),
  batchId: z.string(),
  status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']),
  totalRows: z.number(),
  processedRows: z.number(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
const applyJob = jobBase.extend({ summary: applied.nullable() });
const revertJob = jobBase.extend({
  summary: z
    .object({ cancelledMovements: z.number(), discontinuedProducts: z.number() })
    .nullable(),
});
const issuesPage = z.object({
  items: z.array(
    z.object({
      rowNumber: z.number(),
      field: z.string().nullable(),
      severity: z.enum(['ERROR', 'WARNING']),
      code: z.string(),
      message: z.string(),
    }),
  ),
  total: z.number(),
});

export type ImportBatch = z.infer<typeof batchHeader>;
export type ImportBatchDetail = z.infer<typeof batchDetail>;
export type ImportIssuesPage = z.infer<typeof issuesPage>;
export type AppliedSummary = z.infer<typeof applied>;
export type ApplyJob = z.infer<typeof applyJob>;
export type RevertJob = z.infer<typeof revertJob>;

/** La plantilla que se descarga desde la pantalla (copia de docs/plantillas). */
export const TEMPLATE_URL = '/plantilla-productos.xlsx';

export function uploadImport(file: File, branchId: string | null) {
  const params = new URLSearchParams({ archivo: file.name });
  if (branchId) params.set('branchId', branchId);
  return authedRequest(`/importaciones?${params.toString()}`, {
    method: 'POST',
    file: { data: file, contentType: importContentType(file.name) },
    schema: batchDetail,
  });
}

export const fetchImports = () => authedRequest('/importaciones', { schema: z.array(batchHeader) });

export const fetchImport = (id: string) =>
  authedRequest(`/importaciones/${encodeURIComponent(id)}`, { schema: batchDetail });

export function fetchImportIssues(
  id: string,
  page: { severity: 'ERROR' | 'WARNING' | null; from: number; limit: number },
) {
  const params = new URLSearchParams({ desde: String(page.from), limite: String(page.limit) });
  if (page.severity) params.set('severidad', page.severity);
  return authedRequest(
    `/importaciones/${encodeURIComponent(id)}/incidencias?${params.toString()}`,
    {
      schema: issuesPage,
    },
  );
}

export const acceptImportLocations = (id: string, locations: string[]) =>
  authedRequest(`/importaciones/${encodeURIComponent(id)}/ubicaciones`, {
    method: 'POST',
    body: { locations },
    schema: batchDetail,
  });

export const applyImport = (
  id: string,
  body: { acceptBrands: string[]; acceptCategories: string[]; acceptVehicles: string[] },
) =>
  authedRequest(`/importaciones/${encodeURIComponent(id)}/aplicar`, {
    method: 'POST',
    idempotent: true,
    body,
    schema: applyJob,
  });

/** El último pedido de aplicación del lote; 404 si nunca se pidió. */
export const fetchApplyJob = (id: string) =>
  authedRequest(`/importaciones/${encodeURIComponent(id)}/aplicacion`, { schema: applyJob });

export const revertImport = (id: string, reason: string) =>
  authedRequest(`/importaciones/${encodeURIComponent(id)}/revertir`, {
    method: 'POST',
    body: { reason },
    schema: revertJob,
  });

/** El último pedido de reversión del lote; 404 si nunca se pidió. */
export const fetchRevertJob = (id: string) =>
  authedRequest(`/importaciones/${encodeURIComponent(id)}/reversion`, { schema: revertJob });
