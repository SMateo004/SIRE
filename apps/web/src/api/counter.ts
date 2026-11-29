import {
  catalogSearchResponse,
  productEquivalentsResponse,
  TOKEN_SCOPES,
  type CatalogSearchResponse,
  type ProductEquivalentsResponse,
} from '@sisrep/shared';
import { z } from 'zod';
import { authedRequest } from '../session/authed-request';
import { setAccessToken } from '../session/access-token';
import { announceRenewal } from '../session/tab-sync';

const tokenResponse = z.object({ accessToken: z.string(), scope: z.enum(TOKEN_SCOPES) });

// Rutas de la API que usa el mostrador. Solo se valida lo que las pantallas leen: un campo de más en
// la respuesta no rompe la web (z.object ignora lo desconocido), uno que falte sí.

export const meSchema = z.object({
  user: z.object({ username: z.string() }),
  activeBranchId: z.string().nullable(),
  branches: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
  permissions: z.array(z.string()),
});
export type Me = z.infer<typeof meSchema>;

export const fetchMe = () => authedRequest('/auth/me', { schema: meSchema });

/** Cambia la sucursal activa de la sesión: la API entrega un access token nuevo. */
export async function chooseBranch(branchCode: string): Promise<void> {
  const tokens = await authedRequest('/auth/active-branch', {
    method: 'POST',
    body: { branchCode },
    schema: tokenResponse,
  });
  setAccessToken(tokens.accessToken, tokens.scope);
  // La sucursal activa es de la sesión: las otras pestañas toman el token nuevo.
  announceRenewal(tokens.accessToken, tokens.scope);
}

export type SearchItem = CatalogSearchResponse['items'][number];
export type EquivalentItem = ProductEquivalentsResponse['items'][number];

export function searchCatalog(q: string, options: { cursor?: string; signal?: AbortSignal } = {}) {
  const params = new URLSearchParams({ q });
  if (options.cursor) params.set('cursor', options.cursor);
  return authedRequest(`/catalog/search?${params.toString()}`, {
    schema: catalogSearchResponse,
    ...(options.signal && { signal: options.signal }),
  });
}

export const fetchEquivalents = (productId: string) =>
  authedRequest(`/catalog/products/${encodeURIComponent(productId)}/equivalents`, {
    schema: productEquivalentsResponse,
  });

const stockPage = z.object({
  items: z.array(
    z.object({
      productId: z.string(),
      productName: z.string(),
      sku: z.string(),
      branchId: z.string(),
      branchName: z.string(),
      location: z.string(),
      quantity: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});
export type StockPage = z.infer<typeof stockPage>;

/** Una página de GET /stock sin producto [SUPUESTO IC-18]: se sigue con nextCursor. */
export function fetchStockPage(cursor: string | null, limit = 100) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  return authedRequest(`/stock?${params.toString()}`, { schema: stockPage });
}

export const PAYMENT_METHODS = ['CASH', 'QR', 'TRANSFER', 'CARD'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const totals = z.object({
  gross: z.string(),
  discount: z.string(),
  total: z.string(),
  iva: z.string(),
  it: z.string(),
});

const saleSchema = z.object({
  id: z.string(),
  number: z.number(),
  totals,
  payment: z.object({ method: z.enum(PAYMENT_METHODS), amount: z.string(), change: z.string() }),
  belowMinimum: z.boolean(),
  lines: z.array(
    z.object({
      productId: z.string(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number(),
      unitPrice: z.string(),
      net: z.string(),
      belowMinimum: z.boolean(),
    }),
  ),
});
export type Sale = z.infer<typeof saleSchema>;

export interface SaleInput {
  lines: { productId: string; quantity: number }[];
  payment: { method: PaymentMethod; amount: string };
  physicalInvoiceNumber?: string | null;
  belowMarginAuthorization?: { reason: string };
}

export const createSale = (input: SaleInput) =>
  authedRequest('/ventas', { method: 'POST', body: input, schema: saleSchema });

// Una venta con sus devoluciones, para anularla o devolverla (GET /ventas?numero=).
const saleDetailSchema = z.object({
  id: z.string(),
  number: z.number(),
  status: z.enum(['COMPLETED', 'VOIDED']),
  branchId: z.string(),
  createdAt: z.string(),
  totals,
  payment: z.object({ method: z.enum(PAYMENT_METHODS), amount: z.string(), change: z.string() }),
  voided: z.object({ reason: z.string(), at: z.string() }).nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      productId: z.string(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number(),
      locationId: z.string(),
      unitPrice: z.string(),
      net: z.string(),
    }),
  ),
  returns: z.array(
    z.object({
      id: z.string(),
      reason: z.string(),
      createdAt: z.string(),
      refundTotal: z.string(),
      refundMethod: z.enum(PAYMENT_METHODS),
      items: z.array(z.object({ saleItemId: z.string(), quantity: z.number() })),
    }),
  ),
});
export type SaleDetail = z.infer<typeof saleDetailSchema>;

export const fetchSaleByNumber = (number: number) =>
  authedRequest(`/ventas?numero=${encodeURIComponent(String(number))}`, {
    schema: saleDetailSchema,
  });

export const voidSale = (id: string, reason: string) =>
  authedRequest(`/ventas/${encodeURIComponent(id)}/anular`, {
    method: 'POST',
    body: { reason },
    schema: saleDetailSchema,
  });

export interface ReturnInput {
  items: { saleItemId: string; quantity: number }[];
  reason: string;
  branchId: string;
  locationId: string;
  refundMethod: PaymentMethod;
}

export const returnSale = (id: string, input: ReturnInput) =>
  authedRequest(`/ventas/${encodeURIComponent(id)}/devolver`, {
    method: 'POST',
    body: input,
    schema: saleDetailSchema,
  });

const quoteSchema = z.object({
  id: z.string(),
  number: z.number(),
  status: z.enum(['OPEN', 'CONVERTED']),
  createdAt: z.string(),
  validUntil: z.string(),
  totals,
  lines: z.array(
    z.object({
      productId: z.string(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number(),
      unitPrice: z.string(),
      net: z.string(),
    }),
  ),
});
export type Quote = z.infer<typeof quoteSchema>;

export const createQuote = (lines: { productId: string; quantity: number }[]) =>
  authedRequest('/cotizaciones', { method: 'POST', body: { lines }, schema: quoteSchema });

export const fetchQuote = (id: string) =>
  authedRequest(`/cotizaciones/${encodeURIComponent(id)}`, { schema: quoteSchema });

export type ExtraCostKind = 'FREIGHT' | 'CUSTOMS' | 'OTHER';
export type Allocation = 'BY_VALUE' | 'BY_UNIT';

export interface PurchaseInput {
  branchId: string;
  supplierName?: string;
  items: { productId: string; quantity: string; unitCost: string; location?: string }[];
  extraCosts: { kind: ExtraCostKind; amount: string; allocation: Allocation }[];
}

const purchaseSchema = z.object({
  id: z.string(),
  status: z.string(),
  items: z.array(
    z.object({
      lineNumber: z.number(),
      productId: z.string(),
      quantity: z.string(),
      location: z.string(),
      realUnitCost: z.string().optional(),
    }),
  ),
});
export type Purchase = z.infer<typeof purchaseSchema>;

export const createPurchase = (input: PurchaseInput) =>
  authedRequest('/compras', { method: 'POST', body: input, schema: purchaseSchema });

const reference = z.object({ id: z.string(), name: z.string() });
export const fetchBrands = () => authedRequest('/marcas', { schema: z.array(reference) });
export const fetchCategories = () =>
  authedRequest('/categorias', {
    schema: z.array(reference.extend({ parentId: z.string().nullable() })),
  });

const productSchema = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  brandId: z.string().nullable(),
  categoryId: z.string().nullable(),
  status: z.enum(['ACTIVE', 'DISCONTINUED']),
  priceStatus: z.enum(['PRICE_PENDING', 'SELLABLE']),
  codes: z.array(z.object({ type: z.string(), code: z.string() })),
  locations: z.array(z.object({ branchId: z.string(), location: z.string() })),
  minMargin: z.string().nullable().optional(),
});
export type Product = z.infer<typeof productSchema>;

export type CodeType = 'OEM' | 'SUPPLIER' | 'EAN' | 'OTHER';

export const fetchProduct = (id: string) =>
  authedRequest(`/productos/${encodeURIComponent(id)}`, { schema: productSchema });

export const createProduct = (body: Record<string, unknown>) =>
  authedRequest('/productos', { method: 'POST', body, schema: productSchema });

export const updateProduct = (id: string, body: Record<string, unknown>) =>
  authedRequest(`/productos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
    schema: productSchema,
  });

export const listQuotes = () =>
  authedRequest('/cotizaciones?limit=20', { schema: z.object({ items: z.array(quoteSchema) }) });

export const convertQuote = (id: string, input: Omit<SaleInput, 'lines'>) =>
  authedRequest(`/cotizaciones/${encodeURIComponent(id)}/convertir`, {
    method: 'POST',
    body: input,
    schema: saleSchema,
  });

const priceSchema = z.object({
  price: z.string(),
  priceStatus: z.enum(['PRICE_PENDING', 'SELLABLE']),
  createdAt: z.string(),
});

export const fetchPrice = (productId: string) =>
  authedRequest(`/productos/${encodeURIComponent(productId)}/precios`, {
    schema: z.object({ current: priceSchema.nullable() }),
  });

/** F13: el precio aprobado vuelve vendible el producto (precio.editar). */
export const setPrice = (productId: string, body: { price: string; reason?: string }) =>
  authedRequest(`/productos/${encodeURIComponent(productId)}/precio`, {
    method: 'POST',
    body,
    schema: priceSchema,
  });
