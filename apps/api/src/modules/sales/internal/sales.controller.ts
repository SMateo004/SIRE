import { Idempotent } from '../../../infra/idempotency/index.js';
import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { actorOf, mapRuleErrors, saleView } from './http.js';
import {
  COST_FIELDS,
  createSaleBody,
  idParams,
  MARGIN_FIELDS,
  returnSaleBody,
  saleByNumberQuery,
  saleResponse,
  voidSaleBody,
} from './schemas.js';
import { SalesService } from './sales.service.js';

const ERRORS = {
  403: { description: 'Sin el permiso, o regla que exige autorización (código en `error.code`)' },
  409: { description: 'Conflicto con el estado: stock, venta anulada, política de margen' },
  422: { description: 'Datos inválidos o regla de venta incumplida' },
};

// Venta rápida, anulación y devolución (FLUJOS F7 y F8). Rutas en español por pedido del
// responsable (2026-11-17) [SUPUESTO frente a `CLAUDE.md` §8].
@Controller('ventas')
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @Idempotent()
  @RequirePermission('venta.crear')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Registra y cobra una venta en la sucursal activa',
    tags: ['ventas'],
    body: createSaleBody,
    responses: { 201: { description: 'Venta completada', schema: saleResponse }, ...ERRORS },
  })
  create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(createSaleBody)) input: z.output<typeof createSaleBody>,
  ) {
    return mapRuleErrors(async () =>
      saleView(await this.sales.create(actorOf(request, this.permissions), input)),
    );
  }

  // Buscar una venta por su número, para anularla o devolverla desde la pantalla (PD-13). Mismas
  // reglas que ver por id.
  @Get()
  @RequirePermission('venta.crear')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Busca una venta por su número, con sus devoluciones',
    tags: ['ventas'],
    query: saleByNumberQuery,
    responses: {
      200: { description: 'Venta', schema: saleResponse },
      404: { description: 'No existe o es de una sucursal sin permiso' },
    },
  })
  byNumber(
    @Req() request: FastifyRequest,
    @Query(new ZodPipe(saleByNumberQuery)) query: z.output<typeof saleByNumberQuery>,
  ) {
    return mapRuleErrors(async () =>
      saleView(await this.sales.getByNumber(actorOf(request, this.permissions), query.numero)),
    );
  }

  // Ver una venta: con venta.crear en su sucursal [SUPUESTO]; si no, 404.
  @Get(':id')
  @RequirePermission('venta.crear')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Muestra una venta con sus devoluciones',
    tags: ['ventas'],
    responses: {
      200: { description: 'Venta', schema: saleResponse },
      404: { description: 'No existe' },
    },
  })
  get(@Req() request: FastifyRequest, @Param(new ZodPipe(idParams)) params: { id: string }) {
    return mapRuleErrors(async () =>
      saleView(await this.sales.get(actorOf(request, this.permissions), params.id)),
    );
  }

  @Post(':id/anular')
  @HttpCode(200)
  @RequirePermission('venta.anular')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary:
      'Anula una venta (de cualquier fecha) con motivo; repone el stock con un movimiento inverso',
    tags: ['ventas'],
    body: voidSaleBody,
    responses: { 200: { description: 'Venta anulada', schema: saleResponse }, ...ERRORS },
  })
  void(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(voidSaleBody)) input: z.output<typeof voidSaleBody>,
  ) {
    return mapRuleErrors(async () =>
      saleView(await this.sales.void(actorOf(request, this.permissions), params.id, input)),
    );
  }

  @Post(':id/devolver')
  @HttpCode(200)
  @RequirePermission('venta.devolver')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Registra una devolución parcial o total; repone en la sucursal y ubicación indicadas',
    tags: ['ventas'],
    body: returnSaleBody,
    responses: {
      200: { description: 'Venta con sus devoluciones', schema: saleResponse },
      ...ERRORS,
    },
  })
  return(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(returnSaleBody)) input: z.output<typeof returnSaleBody>,
  ) {
    return mapRuleErrors(async () =>
      saleView(await this.sales.return(actorOf(request, this.permissions), params.id, input)),
    );
  }
}
