import { Idempotent } from '../../../infra/idempotency/index.js';
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { CashCloseService } from './cash-close.service.js';
import { isRealDate } from './dates.js';

export const closeBody = z.strictObject({
  branchId: z.uuid().optional(),
  fecha: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD')
    .refine(isRealDate, 'La fecha no existe')
    .optional(),
  countedCash: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Efectivo contado en bolivianos, con hasta 2 decimales'),
  reason: z.string().trim().max(500).optional(),
  supersedesId: z.uuid().optional(),
});

export const differenceBody = z.strictObject({
  branchId: z.uuid().optional(),
  fecha: closeBody.shape.fecha,
  countedCash: closeBody.shape.countedCash,
  correcting: z.boolean().optional(),
});

export const cashCloseView = z.object({
  id: z.string(),
  branchId: z.string(),
  businessDate: z.string(),
  expectedCash: z.string(),
  countedCash: z.string(),
  difference: z.string().describe('Contado menos esperado'),
  reason: z.string().nullable(),
  closedBy: z.string(),
  closedAt: z.string(),
  supersedesId: z.string().nullable().describe('El cierre que este corrige'),
});

// Cierre de caja real (MW-14): registra lo contado y lo deja inmutable. caja.cerrar es de sucursal:
// la ruta lo pide en la sucursal activa y el servicio, en la sucursal del cierre.
@Controller('caja')
export class CashController {
  constructor(private readonly cash: CashCloseService) {}

  @Post('diferencia')
  @HttpCode(200)
  @RequirePermission('caja.cerrar')
  @ApiDoc({
    summary:
      'Vista previa de la diferencia de caja (contado menos esperado), con la cuenta de la API; no cierra nada',
    tags: ['caja'],
    body: differenceBody,
    responses: {
      200: { description: 'Esperado, contado y diferencia con 2 decimales' },
      403: { description: 'Sin caja.cerrar en la sucursal' },
      422: { description: 'Datos inválidos' },
    },
  })
  difference(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(differenceBody)) body: z.output<typeof differenceBody>,
  ) {
    const auth = request.auth!;
    return this.cash.preview(auth.account, auth.branchId, body);
  }

  @Post('cierres')
  @Idempotent()
  @RequirePermission('caja.cerrar')
  @ApiDoc({
    summary:
      'Cierra la caja de un día: efectivo contado, diferencia con el esperado y motivo; o corrige el cierre vigente',
    tags: ['caja'],
    body: closeBody,
    responses: {
      201: { description: 'Cierre registrado', schema: cashCloseView },
      403: { description: 'Sin caja.cerrar en la sucursal' },
      404: { description: 'La sucursal no existe o está inactiva' },
      409: { description: 'El día ya está cerrado, o el cierre a corregir no es el vigente' },
      422: { description: 'Datos inválidos, día futuro o diferencia sin motivo' },
    },
  })
  close(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(closeBody)) body: z.output<typeof closeBody>,
  ) {
    const auth = request.auth!;
    return this.cash.close(auth.account, auth.branchId, body);
  }
}
