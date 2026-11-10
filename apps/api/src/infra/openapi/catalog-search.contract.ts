import {
  catalogSearchQuery,
  catalogSearchResponse,
  productEquivalentsParams,
  productEquivalentsResponse,
} from '@sisrep/shared';
import { z } from 'zod';
import { errorResponseSchema } from '../http/index.js';

// Contrato del buscador publicado antes de existir el endpoint. Cuando se implemente, el controlador
// usa estos mismos esquemas y OpenApiBuilder pasa a generar estas rutas.
type JsonSchema = Record<string, unknown>;

function schemaOf(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json: JsonSchema = { ...z.toJSONSchema(schema, { io }) };
  delete json['$schema'];
  return json;
}

function parameters(schema: z.ZodObject, location: 'query' | 'path'): JsonSchema[] {
  const object = schemaOf(schema, 'input') as {
    properties: Record<string, JsonSchema>;
    required?: string[];
  };
  return Object.entries(object.properties).map(([name, property]) => {
    const { description, ...rest } = property;
    return {
      name,
      in: location,
      required: object.required?.includes(name) ?? false,
      ...(description !== undefined && { description }),
      ...(property['type'] === 'array' && { style: 'form', explode: true }),
      schema: rest,
    };
  });
}

const errorContent = {
  'application/json': { schema: schemaOf(errorResponseSchema, 'output') },
};
const errors = {
  '401': { description: 'No autenticado', content: errorContent },
  '403': { description: 'Sin el permiso producto.ver', content: errorContent },
  '422': { description: 'Parámetros inválidos', content: errorContent },
};

const VIEW_NOTE =
  'La variante depende del permiso: `view: BASIC` sin `producto.ver_costo` (el objeto no admite costo ni margen) y `view: WITH_COST` con él.';

export function buildCatalogSearchContract(): JsonSchema {
  return {
    openapi: '3.1.0',
    info: {
      title: 'SIS REP API: buscador del catálogo',
      version: '0.1.0',
      description:
        'Contrato propuesto (ADR-027). Los endpoints todavía no existen. Los campos de precio y stock se llenan cuando lleguen los HITOS 5 y 6.',
    },
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    },
    paths: {
      '/api/v1/catalog/search': {
        get: {
          summary: 'Buscar productos por código, texto o vehículo',
          description: `Objetivo: p95 < 300 ms. ${VIEW_NOTE}`,
          tags: ['catalog'],
          'x-required-permission': 'producto.ver',
          parameters: parameters(catalogSearchQuery, 'query'),
          responses: {
            '200': {
              description: 'Resultados, facetas y cursor',
              content: {
                'application/json': { schema: schemaOf(catalogSearchResponse, 'output') },
              },
            },
            ...errors,
          },
        },
      },
      '/api/v1/catalog/products/{id}/equivalents': {
        get: {
          summary: 'Equivalentes de un producto',
          description: `Con stock por sucursal; primero los IDENTICAL y después los ALTERNATIVE (F4). No infiere transitividad. ${VIEW_NOTE}`,
          tags: ['catalog'],
          'x-required-permission': 'producto.ver',
          parameters: parameters(productEquivalentsParams, 'path'),
          responses: {
            '200': {
              description: 'Equivalentes directos del producto',
              content: {
                'application/json': { schema: schemaOf(productEquivalentsResponse, 'output') },
              },
            },
            '404': { description: 'Producto inexistente', content: errorContent },
            ...errors,
          },
        },
      },
    },
  };
}
