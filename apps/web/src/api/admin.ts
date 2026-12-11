import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

// Rutas de configuración y reportes que usa el ADMIN. Como en counter.ts, solo se valida lo que las
// pantallas leen.

const marginSettings = z.object({
  globalMinMargin: z.string().nullable().optional(),
  belowMarginRequiresAuthorization: z.boolean().optional(),
});
export type MarginSettings = z.infer<typeof marginSettings>;

export const fetchMarginSettings = () =>
  authedRequest('/configuracion/margen', { schema: marginSettings });

/** null quita el margen global (precio.editar). */
export const setGlobalMargin = (minMargin: string | null) =>
  authedRequest('/configuracion/margen-global', {
    method: 'PUT',
    body: { minMargin },
    schema: marginSettings,
  });

/** Interruptor de la autorización bajo el margen (configuracion.gestionar). */
export const setMarginSwitch = (enabled: boolean) =>
  authedRequest('/configuracion/alerta-margen', {
    method: 'PUT',
    body: { belowMarginRequiresAuthorization: enabled },
    schema: marginSettings,
  });

const category = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  minMargin: z.string().nullable().optional(),
});
export type CategoryWithMargin = z.infer<typeof category>;

export const fetchCategoriesWithMargin = () =>
  authedRequest('/categorias', { schema: z.array(category) });

export const setCategoryMargin = (categoryId: string, minMargin: string | null) =>
  authedRequest(`/categorias/${encodeURIComponent(categoryId)}/margen-minimo`, {
    method: 'PUT',
    body: { minMargin },
    schema: z.object({ categoryId: z.string(), minMargin: z.string().nullable() }),
  });

const taxVersion = z.object({ iva: z.string(), it: z.string(), validFrom: z.string() });
const taxes = z.object({
  iva: z.string(),
  it: z.string(),
  isDefault: z.boolean(),
  validFrom: z.string().nullable(),
  scheduled: taxVersion.nullable(),
  history: z.array(taxVersion.extend({ reason: z.string(), cancelled: z.boolean() })),
});
export type Taxes = z.infer<typeof taxes>;

export const fetchTaxes = () => authedRequest('/configuracion/impuestos', { schema: taxes });

/** Sin validFrom, el cambio rige desde ya; con él, queda programado (ADR-015). */
export const setTaxes = (body: { iva: string; it: string; reason: string; validFrom?: string }) =>
  authedRequest('/configuracion/impuestos', { method: 'PUT', body, schema: taxes });

export const cancelScheduledTaxes = (reason: string) =>
  authedRequest('/configuracion/impuestos/programado/anular', {
    method: 'POST',
    body: { reason },
    schema: taxes,
  });

const exchangeRate = z.object({
  currency: z.literal('USD'),
  rate: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type ExchangeRate = z.infer<typeof exchangeRate>;

export const fetchExchangeRate = () =>
  authedRequest('/configuracion/tipo-cambio', { schema: exchangeRate });

export const setExchangeRate = (body: { rate: string; reason: string }) =>
  authedRequest('/configuracion/tipo-cambio', { method: 'PUT', body, schema: exchangeRate });

const amount = z.string();
const cashCloseRecord = z.object({
  id: z.string(),
  branchId: z.string(),
  businessDate: z.string(),
  expectedCash: amount,
  countedCash: amount,
  difference: amount,
  reason: z.string().nullable(),
  closedBy: z.string(),
  closedAt: z.string(),
  supersedesId: z.string().nullable(),
});
const dailyReport = z.object({
  date: z.string(),
  branch: z.object({ id: z.string(), name: z.string() }),
  sales: z.array(
    z.object({
      id: z.string(),
      number: z.number(),
      status: z.enum(['COMPLETED', 'VOIDED']),
      createdAt: z.string(),
      seller: z.string(),
      total: amount,
      belowMinimum: z.boolean(),
      physicalInvoiceNumber: z.string().nullable(),
      payments: z.array(z.object({ method: z.string(), amount, change: amount })),
    }),
  ),
  summary: z.object({
    completedCount: z.number(),
    completedTotal: amount,
    voidedCount: z.number(),
    voidedTotal: amount,
    discount: amount,
    iva: amount,
    it: amount,
    belowMinimumCount: z.number(),
    cost: amount.optional(),
  }),
  cashClose: z.object({
    byMethod: z.array(
      z.object({
        method: z.string(),
        salesCount: z.number(),
        received: amount,
        change: amount,
        net: amount,
        refunds: amount,
      }),
    ),
    refunds: z.object({ count: z.number(), total: amount }),
    expectedCash: amount,
    close: cashCloseRecord.extend({ changedSinceClose: z.boolean() }).nullable(),
  }),
});
export type DailyReport = z.infer<typeof dailyReport>;
export type CashCloseRecord = z.infer<typeof cashCloseRecord>;

/** Cierre de caja (caja.cerrar): la API calcula el esperado; aquí viaja lo contado. */
export const closeCash = (body: {
  branchId: string | null;
  fecha: string;
  countedCash: string;
  reason?: string;
  supersedesId?: string;
}) => {
  const { branchId, ...rest } = body;
  return authedRequest('/caja/cierres', {
    method: 'POST',
    idempotent: true,
    body: { ...rest, ...(branchId && { branchId }) },
    schema: cashCloseRecord,
  });
};

/** Lo que la API calcula antes de cerrar: esperado, contado y diferencia (la web no resta nada). */
export const cashPreview = z.object({
  expectedCash: z.string(),
  countedCash: z.string(),
  difference: z.string(),
  reasonRequired: z.boolean(),
});
export type CashPreview = z.infer<typeof cashPreview>;

export const previewCashDifference = (body: {
  branchId: string | null;
  fecha: string;
  countedCash: string;
  correcting: boolean;
}) => {
  const { branchId, ...rest } = body;
  return authedRequest('/caja/diferencia', {
    method: 'POST',
    body: { ...rest, ...(branchId && { branchId }) },
    schema: cashPreview,
  });
};

/** Solo lectura: ventas del día y cierre de caja (reporte.ver). */
export function fetchDailyReport(date: string, branchId: string | null) {
  const params = new URLSearchParams({ fecha: date });
  if (branchId) params.set('branchId', branchId);
  return authedRequest(`/reportes/ventas-del-dia?${params.toString()}`, { schema: dailyReport });
}

const ruleView = z.array(
  z.object({
    name: z.string(),
    label: z.string(),
    value: z.string(),
    defaultValue: z.string(),
    isDefault: z.boolean(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
  }),
);
export type RuleSetting = z.infer<typeof ruleView>[number];

/** Reglas de negocio que el dueño todavía no decidió (configuracion.gestionar). */
export const fetchRules = () => authedRequest('/configuracion/reglas', { schema: ruleView });

export const setRule = (name: string, body: { value: string; reason: string }) =>
  authedRequest(`/configuracion/reglas/${name}`, { method: 'PUT', body, schema: ruleView });
