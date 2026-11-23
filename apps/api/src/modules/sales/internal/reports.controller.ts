import { Controller, Get, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { cashCloseView } from './cash.controller.js';
import { DailyReportService, todayInBolivia } from './daily-report.service.js';
import { isRealDate } from './dates.js';

const dailyQuery = z.strictObject({
  fecha: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD')
    .refine(isRealDate, 'La fecha no existe')
    .optional(),
  branchId: z.uuid().optional(),
});

const amount = z.string();
const dailyReport = z.object({
  date: z.string(),
  branch: z.object({ id: z.string(), name: z.string() }),
  sales: z.array(
    z.object({
      id: z.string(),
      number: z.number(),
      status: z.enum(['COMPLETED', 'VOIDED']),
      createdAt: z.string(),
      seller: z.string(),
      total: amount,
      belowMinimum: z.boolean(),
      physicalInvoiceNumber: z.string().nullable(),
      payments: z.array(z.object({ method: z.string(), amount, change: amount })),
    }),
  ),
  summary: z.object({
    completedCount: z.number(),
    completedTotal: amount,
    voidedCount: z.number(),
    voidedTotal: amount,
    discount: amount,
    iva: amount,
    it: amount,
    belowMinimumCount: z.number(),
    cost: amount.optional().describe('Solo con producto.ver_costo'),
  }),
  cashClose: z.object({
    byMethod: z.array(
      z.object({
        method: z.string(),
        salesCount: z.number(),
        received: amount,
        change: amount,
        net: amount,
        refunds: amount.describe('Devuelto con esta forma de reintegro'),
      }),
    ),
    refunds: z.object({ count: z.number(), total: amount }),
    expectedCash: amount.describe('Efectivo neto de ventas menos devoluciones en efectivo'),
    close: cashCloseView
      .extend({ changedSinceClose: z.boolean() })
      .nullable()
      .describe('Cierre vigente del día, si se registró'),
  }),
});

// Reporte de ventas del día y caja: solo lectura. El cierre se registra en POST /caja/cierres.
@Controller('reportes')
export class ReportsController {
  constructor(private readonly reports: DailyReportService) {}

  @Get('ventas-del-dia')
  @RequirePermission('reporte.ver')
  @SensitiveFields('producto.ver_costo', ['cost'])
  @ApiDoc({
    summary: 'Ventas del día y cierre de caja de una sucursal (por defecto, la activa y hoy)',
    tags: ['reportes'],
    query: dailyQuery,
    responses: {
      200: { description: 'Ventas, totales y caja del día', schema: dailyReport },
      404: { description: 'La sucursal no existe o está inactiva' },
      422: { description: 'Fecha inválida, o sin sucursal elegida ni activa' },
    },
  })
  daily(
    @Query(new ZodPipe(dailyQuery)) query: z.infer<typeof dailyQuery>,
    @Req() request: FastifyRequest,
  ) {
    const auth = request.auth!;
    return this.reports.report(
      auth.account.organizationId,
      query.branchId ?? auth.branchId,
      query.fecha ?? todayInBolivia(),
    );
  }
}
