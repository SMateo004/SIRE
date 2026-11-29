import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import {
  catalogSearchQuery,
  catalogSearchResponse,
  productEquivalentsParams,
  productEquivalentsResponse,
} from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { authOf } from './products.controller.js';
import { type SearchViewer, SearchService } from './search.service.js';

// Buscador del catálogo (CLAUDE.md §7, ADR-027 §8) con el contrato de packages/shared. Sin
// producto.ver_costo la respuesta es BASIC y no trae costo ni margen; el interceptor los quita igual
// si alguno se escapara.
const COST_FIELDS = ['realCost', 'margin'] as const;

// `attr` se repite en la URL; con un solo valor llega como texto y no como lista.
const searchQuery = z.preprocess(
  (value) =>
    value && typeof value === 'object' && typeof (value as { attr?: unknown }).attr === 'string'
      ? { ...value, attr: [(value as { attr: string }).attr] }
      : value,
  catalogSearchQuery,
);

@Controller('catalog')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('search')
  @RequirePermission('producto.ver')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary: 'Buscar productos por código, texto o vehículo; exactas arriba y parciales debajo',
    tags: ['catalog'],
    query: catalogSearchQuery,
    responses: {
      200: { description: 'Resultados, facetas y cursor', schema: catalogSearchResponse },
      422: { description: 'Parámetros inválidos o cursor ilegible' },
    },
  })
  async find(
    @Query(new ZodPipe(searchQuery)) query: z.output<typeof catalogSearchQuery>,
    @Req() request: FastifyRequest,
  ) {
    const viewer = await this.viewer(request);
    return this.search.search(authOf(request).account.organizationId, viewer, query);
  }

  @Get('products/:id/equivalents')
  @RequirePermission('producto.ver')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary: 'Equivalentes directos de un producto, con stock por sucursal',
    tags: ['catalog'],
    responses: {
      200: { description: 'Equivalentes', schema: productEquivalentsResponse },
      404: { description: 'Producto inexistente' },
    },
  })
  async equivalents(
    @Param(new ZodPipe(productEquivalentsParams)) params: z.infer<typeof productEquivalentsParams>,
    @Req() request: FastifyRequest,
  ) {
    const viewer = await this.viewer(request);
    return this.search.equivalents(authOf(request).account.organizationId, viewer, params.id);
  }

  private async viewer(request: FastifyRequest): Promise<SearchViewer> {
    const auth = authOf(request);
    return {
      account: auth.account,
      activeBranchId: auth.branchId,
      withCost: await this.permissions.has(auth.account, 'producto.ver_costo'),
    };
  }
}
