import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

const movement = z.object({
  id: z.string(),
  type: z.string(),
  quantity: z.string(),
  location: z.string(),
  reason: z.string(),
  createdAt: z.string(),
});
const kardex = z.object({ stock: z.string(), movements: z.array(movement) });
export type Movement = z.infer<typeof movement>;
export type Kardex = z.infer<typeof kardex>;

/** Historial de un producto en una sucursal, del movimiento más nuevo al más viejo. */
export const fetchMovements = (productId: string, branchId: string) =>
  authedRequest(
    `/productos/${encodeURIComponent(productId)}/kardex?branchId=${encodeURIComponent(branchId)}`,
    { schema: kardex },
  );

const adjusted = z.object({ stockAfter: z.string() });

/** Ajuste con motivo (conteo o merma): la cantidad es positiva si entra y negativa si sale. */
export const adjustStock = (body: {
  productId: string;
  branchId: string;
  quantity: string;
  reason: string;
}) => authedRequest('/stock/ajustes', { method: 'POST', body, schema: adjusted });
