import { Idempotent } from '../../../infra/idempotency/index.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PurchaseService } from './purchase.service.js';
import {
  marginPreviewResponse,
  PURCHASE_COST_FIELDS,
  PURCHASE_MARGIN_FIELDS,
  purchaseBody,
  purchaseParams,
  purchaseResponse,
} from './schemas.js';

const authOf = (request: FastifyRequest) => {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
};

// CLAUDE.md §4 (C-7): compra.registrar_costo ve el costo real de la compra, sin ver costos fuera de
// ella; producto.ver_costo los ve en todas partes.
const PURCHASE_COST_VIEWERS = ['producto.ver_costo', 'compra.registrar_costo'] as const;

@Controller('compras')
export class PurchaseController {
  constructor(private readonly purchases: PurchaseService) {}

  @Post()
  @Idempotent()
  @RequirePermission('compra.crear')
  @HttpCode(201)
  @SensitiveFields(PURCHASE_COST_VIEWERS, PURCHASE_COST_FIELDS)
  @SensitiveFields('margen.ver', PURCHASE_MARGIN_FIELDS)
  @ApiDoc({
    summary:
      'Ingreso de mercadería: compra confirmada con ítems y costos adicionales, prorrateados al centavo',
    tags: ['compras'],
    body: purchaseBody,
    responses: {
      201: { description: 'Compra registrada y stock ingresado', schema: purchaseResponse },
      403: { description: 'Sin compra.crear, compra.registrar_costo o compra.confirmar' },
      404: {
        description: 'Producto o sucursal inexistentes, o sin compra.recepcionar en la sucursal',
      },
      409: {
        description: 'El producto ya tiene otra ubicación en la sucursal (LOCATION_MISMATCH)',
      },
      422: {
        description:
          'Datos inválidos, falta la ubicación (LOCATION_REQUIRED) o el prorrateo no es posible',
      },
    },
  })
  async create(
    @Body(new ZodPipe(purchaseBody)) body: z.infer<typeof purchaseBody>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof purchaseResponse>> {
    return this.purchases.create(authOf(request), body);
  }

  @Post('vista-margen')
  @RequirePermission('compra.crear')
  @HttpCode(200)
  @SensitiveFields('margen.ver', PURCHASE_MARGIN_FIELDS)
  @ApiDoc({
    summary:
      'Sin guardar nada: qué precios vigentes quedarían bajo el margen mínimo con el costo promedio que dejaría esta compra',
    tags: ['compras'],
    body: purchaseBody,
    responses: {
      200: { description: 'Avisos de margen', schema: marginPreviewResponse },
      403: {
        description: 'Sin compra.crear, compra.registrar_costo, compra.confirmar o margen.ver',
      },
      404: { description: 'Sin compra.recepcionar en la sucursal' },
      422: { description: 'Datos inválidos o el prorrateo no es posible' },
    },
  })
  async previewMargins(
    @Body(new ZodPipe(purchaseBody)) body: z.infer<typeof purchaseBody>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof marginPreviewResponse>> {
    return this.purchases.previewMargins(authOf(request), body);
  }

  @Get(':id')
  @RequirePermission('compra.crear')
  @SensitiveFields(PURCHASE_COST_VIEWERS, PURCHASE_COST_FIELDS)
  @SensitiveFields('margen.ver', PURCHASE_MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Una compra con sus ítems; los costos solo con producto.ver_costo',
    tags: ['compras'],
    responses: {
      200: { description: 'La compra', schema: purchaseResponse },
      404: { description: 'No existe, es de otra organización o de una sucursal que no puede ver' },
    },
  })
  async get(
    @Param(new ZodPipe(purchaseParams)) params: z.infer<typeof purchaseParams>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof purchaseResponse>> {
    return this.purchases.get(authOf(request), params.id);
  }
}
