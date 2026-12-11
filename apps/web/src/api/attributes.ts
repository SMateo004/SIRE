import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

// Atributos de producto que define el admin (OLEADA 3).

export const ATTRIBUTE_TYPES = ['TEXT', 'NUMBER', 'BOOLEAN', 'LIST'] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

const attribute = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  dataType: z.enum(ATTRIBUTE_TYPES),
  unitLabel: z.string().nullable(),
  options: z.array(z.string()).nullable(),
  required: z.boolean(),
  filterable: z.boolean(),
  categoryIds: z.array(z.string()),
  productCount: z.number(),
});
export type Attribute = z.infer<typeof attribute>;

export interface AttributeForm {
  label: string;
  unitLabel: string | null;
  options: string[] | null;
  required: boolean;
  filterable: boolean;
  categoryIds: string[];
}

const enc = encodeURIComponent;

export const fetchAttributes = () => authedRequest('/atributos', { schema: z.array(attribute) });

export const createAttribute = (body: AttributeForm & { key: string; dataType: AttributeType }) =>
  authedRequest('/atributos', { method: 'POST', body, schema: attribute });

export const updateAttribute = (id: string, body: AttributeForm & { reason: string }) =>
  authedRequest(`/atributos/${enc(id)}`, { method: 'PUT', body, schema: attribute });

export const deleteAttribute = (id: string, reason: string) =>
  authedRequest(`/atributos/${enc(id)}`, {
    method: 'DELETE',
    body: { reason },
    schema: z.undefined(),
  });

// Lectura para quien da de alta o edita productos (producto.ver): dibuja los campos del admin.
export const fetchAttributeDefinitions = () =>
  authedRequest('/atributos/definiciones', { schema: z.array(attribute) });
