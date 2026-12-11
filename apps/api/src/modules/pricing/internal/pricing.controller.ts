import { Controller, Get, Param, Req, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { type PriceRecord, PricingService } from './pricing.service.js';

const priceView = z.object({
  productId: z.string(),
  price: z.string(),
  priceStatus: z.enum(['PRICE_PENDING', 'SELLABLE']),
  approvedByUserId: z.string(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
const historyResponse = z.object({ current: priceView.nullable(), history: z.array(priceView) });

const view = (record: PriceRecord): z.infer<typeof priceView> => ({
  ...record,
  createdAt: record.createdAt.toISOString(),
});

function authOf(request: FastifyRequest) {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
}

// F13 (ADR-017): historial de precios de un producto. Fijar el precio (POST /productos/:id/precio)
// vive en catálogo, que junta el costo de inventario y la fórmula del margen de ventas.
@Controller('productos')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  // Con producto.ver: el precio de venta lo ve quien vende [SUPUESTO V-19]; no es un costo.
  @Get(':id/precios')
  @RequirePermission('producto.ver')
  @ApiDoc({
    summary: 'Precio vigente e historial de precios del producto, del más nuevo al más viejo',
    tags: ['precios'],
    responses: {
      200: { description: 'Precio vigente e historial', schema: historyResponse },
      404: { description: 'El producto no existe' },
    },
  })
  async history(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(z.strictObject({ id: z.uuid({ message: 'Identificador inválido' }) })))
    params: { id: string },
  ) {
    const result = await this.pricing.history(authOf(request).account.organizationId, params.id);
    return {
      current: result.current ? view(result.current) : null,
      history: result.history.map(view),
    };
  }
}
