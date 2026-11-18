import { Body, Controller, Get, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { type PriceRecord, PricingService } from './pricing.service.js';

// Dinero como texto, hasta 4 decimales (ADR-004 y V-2), mayor que cero.
const priceText = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'Precio con punto decimal y hasta 4 decimales, como texto')
  .refine((value) => !/^0+(\.0+)?$/.test(value), 'El precio tiene que ser mayor que cero');

const idParams = z.strictObject({ id: z.uuid({ message: 'Identificador inválido' }) });
const setPriceBody = z.strictObject({
  price: priceText,
  reason: z.string().trim().max(500).optional(),
});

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

// F13 (ADR-017): fijar el precio de venta de un producto, con historial y auditoría.
@Controller('productos')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Post(':id/precio')
  @RequirePermission('precio.editar')
  @ApiDoc({
    summary: 'Fija el precio de venta vigente del producto y lo vuelve vendible',
    tags: ['precios'],
    body: setPriceBody,
    responses: {
      201: { description: 'Precio vigente', schema: priceView },
      403: { description: 'Sin precio.editar' },
      404: { description: 'El producto no existe' },
      422: { description: 'Precio inválido' },
    },
  })
  async setPrice(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(setPriceBody)) body: z.output<typeof setPriceBody>,
  ) {
    const auth = authOf(request);
    return view(
      await this.pricing.setPrice({
        organizationId: auth.account.organizationId,
        userId: auth.account.id,
        productId: params.id,
        price: body.price,
        reason: body.reason,
      }),
    );
  }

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
    @Param(new ZodPipe(idParams)) params: { id: string },
  ) {
    const result = await this.pricing.history(authOf(request).account.organizationId, params.id);
    return {
      current: result.current ? view(result.current) : null,
      history: result.history.map(view),
    };
  }
}
