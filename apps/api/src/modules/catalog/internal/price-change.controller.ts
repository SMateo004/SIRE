import { Body, Controller, ForbiddenException, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { priceText } from '../../pricing/index.js';
import { type PriceAssessment, PriceChangeService } from './price-change.service.js';
import { authOf } from './products.controller.js';

// F13 (ADR-017): fijar el precio de venta con el margen a la vista. Ruta movida desde pricing: aquí
// están juntos el costo (inventario) y la fórmula del margen (ventas).

const idParams = z.strictObject({ id: z.uuid({ message: 'Identificador inválido' }) });
const setPriceBody = z.strictObject({
  price: priceText,
  reason: z.string().trim().max(500).optional(),
  // Bajo el mínimo en alguna sucursal, el precio se aprueba solo con esta confirmación (PLAN.md §1).
  confirmBelowMinimum: z.boolean().default(false),
});
const previewBody = z.strictObject({ price: priceText });

const branchMargin = z.object({
  branchId: z.string(),
  branchName: z.string(),
  margin: z.string().optional().describe('Solo con margen.ver'),
  minMargin: z.string().nullable().optional().describe('Solo con margen.ver'),
  level: z.enum(['PRODUCT', 'CATEGORY', 'GLOBAL']).nullable().optional(),
  belowMinimum: z.boolean(),
  unitCost: z.string().optional().describe('Solo con producto.ver_costo'),
});
const assessmentView = z.object({
  branches: z.array(branchMargin),
  belowMinimum: z.boolean(),
});
const priceView = z.object({
  productId: z.string(),
  price: z.string(),
  priceStatus: z.enum(['PRICE_PENDING', 'SELLABLE']),
  approvedByUserId: z.string(),
  reason: z.string().nullable(),
  createdAt: z.string(),
  assessment: assessmentView,
});

const MARGIN_FIELDS = ['margin', 'minMargin', 'level'] as const;
const COST_FIELDS = ['unitCost'] as const;

@Controller('productos')
export class PriceChangeController {
  constructor(
    private readonly prices: PriceChangeService,
    private readonly permissions: PermissionService,
  ) {}

  @Post(':id/precio/vista')
  @HttpCode(200)
  @RequirePermission('precio.editar')
  // Además exige margen.ver dentro del método, como vista-margen: sin él, probar precios y mirar
  // belowMinimum sería un oráculo del costo.
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary:
      'Margen que dejaría un precio en cada sucursal donde el producto tiene costo, sin guardar nada',
    tags: ['precios'],
    body: previewBody,
    responses: {
      200: { description: 'Margen por sucursal', schema: assessmentView },
      403: { description: 'Sin precio.editar o sin margen.ver' },
      404: { description: 'El producto no existe' },
    },
  })
  async preview(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(previewBody)) body: z.output<typeof previewBody>,
  ): Promise<z.infer<typeof assessmentView>> {
    const { account } = authOf(request);
    if (!(await this.permissions.has(account, 'margen.ver'))) throw new ForbiddenException();
    const assessment = await this.prices.assess(account.organizationId, params.id, body.price);
    return this.visible(request, assessment);
  }

  @Post(':id/precio')
  @RequirePermission('precio.editar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary:
      'Fija el precio de venta vigente del producto y lo vuelve vendible; bajo el margen mínimo pide confirmBelowMinimum',
    tags: ['precios'],
    body: setPriceBody,
    responses: {
      201: { description: 'Precio vigente, con el margen por sucursal', schema: priceView },
      403: { description: 'Sin precio.editar' },
      404: { description: 'El producto no existe' },
      422: { description: 'Precio inválido, o bajo el margen mínimo sin confirmar' },
    },
  })
  async setPrice(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(setPriceBody)) body: z.output<typeof setPriceBody>,
  ): Promise<z.infer<typeof priceView>> {
    const { account } = authOf(request);
    const { record, assessment } = await this.prices.setPrice({
      organizationId: account.organizationId,
      userId: account.id,
      productId: params.id,
      price: body.price,
      reason: body.reason,
      confirmBelowMinimum: body.confirmBelowMinimum,
      canSeeMargin: await this.permissions.has(account, 'margen.ver'),
    });
    return {
      ...record,
      createdAt: record.createdAt.toISOString(),
      assessment: await this.visible(request, assessment),
    };
  }

  /** Sin margen.ver no viajan margen ni mínimo; sin producto.ver_costo, no viaja el costo. */
  private async visible(
    request: FastifyRequest,
    assessment: PriceAssessment,
  ): Promise<z.infer<typeof assessmentView>> {
    const { account } = authOf(request);
    const margin = await this.permissions.has(account, 'margen.ver');
    const cost = await this.permissions.has(account, 'producto.ver_costo');
    return {
      belowMinimum: assessment.belowMinimum,
      branches: assessment.branches.map((b) => ({
        branchId: b.branchId,
        branchName: b.branchName,
        belowMinimum: b.belowMinimum,
        ...(margin && { margin: b.margin, minMargin: b.minMargin, level: b.level }),
        ...(cost && { unitCost: b.unitCost }),
      })),
    };
  }
}
