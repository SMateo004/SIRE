import { Body, Controller, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import { parseMoney, RULE_SETTING_NAMES } from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { SettingsService } from './settings.service.js';

// Tasa como texto, 0 ≤ t < 1 y hasta 4 decimales: el mismo formato que lee ventas.
const rateText = z
  .string()
  .regex(/^0(\.\d{1,4})?$/, 'Tasa entre 0 y 1, con punto decimal y hasta 4 decimales');
const reason = z.string().trim().min(1, 'El motivo es obligatorio').max(500);

export const taxesBody = z
  .strictObject({
    iva: rateText,
    it: rateText,
    reason,
    // Fecha y hora con zona (ISO 8601). Sin ella, el cambio rige desde ya.
    validFrom: z.iso
      .datetime({ offset: true, message: 'Fecha y hora con zona (ISO 8601)' })
      .optional(),
  })
  // Zod corre el refine aunque una tasa ya haya fallado: con un texto inválido no hay suma.
  .refine(
    (body) => {
      const [iva, it] = [parseMoney(body.iva), parseMoney(body.it)];
      return iva === null || it === null || iva.plus(it).lt(1);
    },
    {
      message: 'IVA más IT tiene que ser menor que 100 %',
      path: ['it'],
    },
  );

export const exchangeRateBody = z.strictObject({
  rate: z
    .string()
    .regex(/^\d{1,4}(\.\d{1,4})?$/, 'Bolivianos por dólar, con punto decimal y hasta 4 decimales')
    .refine(
      (value) => parseMoney(value)?.gt(0) ?? false,
      'El tipo de cambio tiene que ser mayor que 0',
    ),
  reason,
});

export const ruleBody = z.strictObject({ value: z.string().min(1).max(60), reason });
export const ruleParams = z.strictObject({
  name: z.enum(RULE_SETTING_NAMES as [string, ...string[]]),
});
const ruleView = z.array(
  z.object({
    name: z.string(),
    label: z.string(),
    value: z.string(),
    defaultValue: z.string(),
    isDefault: z.boolean(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
  }),
);

export const cancelScheduledBody = z.strictObject({ reason });

const taxVersion = z.object({ iva: z.string(), it: z.string(), validFrom: z.string() });
const taxesView = z.object({
  iva: z.string(),
  it: z.string(),
  isDefault: z.boolean(),
  validFrom: z.string().nullable().describe('Desde cuándo rigen las tasas vigentes'),
  scheduled: taxVersion.nullable().describe('Cambio programado, que todavía no empezó'),
  history: z.array(taxVersion.extend({ reason: z.string(), cancelled: z.boolean() })),
});
const exchangeRateView = z.object({
  currency: z.literal('USD'),
  rate: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

function organizationOf(request: FastifyRequest): string {
  return request.auth!.account.organizationId;
}

function actorOf(request: FastifyRequest) {
  const { account } = request.auth!;
  return { organizationId: account.organizationId, userId: account.id };
}

// Las cargas tributarias son configuración versionada y auditada, nunca una constante (CLAUDE.md
// §3, D-04). El tipo de cambio es solo de referencia: ningún cálculo lo usa todavía [SUPUESTO MW-12].
@Controller('configuracion')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('impuestos')
  @RequirePermission('configuracion.gestionar')
  @ApiDoc({
    summary: 'Tasas de IVA e IT vigentes, el cambio programado y el historial de vigencias',
    tags: ['configuración'],
    responses: { 200: { description: 'Tasas vigentes', schema: taxesView } },
  })
  getTaxes(@Req() request: FastifyRequest) {
    return this.settings.taxes(organizationOf(request));
  }

  @Put('impuestos')
  @HttpCode(200)
  @RequirePermission('configuracion.gestionar')
  @ApiDoc({
    summary:
      'Crea una vigencia nueva de IVA e IT, desde ya o programada, con motivo; queda en la auditoría',
    tags: ['configuración'],
    body: taxesBody,
    responses: {
      200: { description: 'Tasas vigentes', schema: taxesView },
      409: { description: 'Ya hay un cambio programado (TAX_CHANGE_SCHEDULED)' },
      422: { description: 'Tasas inválidas, sin motivo o con vigencia en el pasado' },
    },
  })
  setTaxes(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(taxesBody)) body: z.output<typeof taxesBody>,
  ) {
    return this.settings.setTaxes(actorOf(request), body);
  }

  @Post('impuestos/programado/anular')
  @HttpCode(200)
  @RequirePermission('configuracion.gestionar')
  @ApiDoc({
    summary: 'Anula el cambio de impuestos programado, antes de que empiece, con motivo',
    tags: ['configuración'],
    body: cancelScheduledBody,
    responses: {
      200: { description: 'Tasas vigentes', schema: taxesView },
      404: { description: 'No hay un cambio programado' },
      422: { description: 'Sin motivo' },
    },
  })
  cancelScheduledTaxes(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(cancelScheduledBody)) body: z.output<typeof cancelScheduledBody>,
  ) {
    return this.settings.cancelScheduledTaxes(actorOf(request), body.reason);
  }

  @Get('tipo-cambio')
  @RequirePermission('tipo_cambio.gestionar')
  @ApiDoc({
    summary: 'Tipo de cambio de referencia (bolivianos por dólar)',
    tags: ['configuración'],
    responses: { 200: { description: 'Tipo de cambio', schema: exchangeRateView } },
  })
  getExchangeRate(@Req() request: FastifyRequest) {
    return this.settings.exchangeRate(organizationOf(request));
  }

  @Put('tipo-cambio')
  @HttpCode(200)
  @RequirePermission('tipo_cambio.gestionar')
  @ApiDoc({
    summary: 'Fija el tipo de cambio de referencia, con motivo; queda en la auditoría',
    tags: ['configuración'],
    body: exchangeRateBody,
    responses: {
      200: { description: 'Tipo de cambio', schema: exchangeRateView },
      422: { description: 'Valor inválido o sin motivo' },
    },
  })
  setExchangeRate(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(exchangeRateBody)) body: z.output<typeof exchangeRateBody>,
  ) {
    return this.settings.setExchangeRate(organizationOf(request), body);
  }

  @Get('reglas')
  @RequirePermission('configuracion.gestionar')
  @ApiDoc({
    summary:
      'Reglas de negocio que el dueño todavía no decidió, con su valor vigente y las opciones (nunca costos)',
    tags: ['configuración'],
    responses: { 200: { description: 'Reglas', schema: ruleView } },
  })
  getRules(@Req() request: FastifyRequest) {
    return this.settings.rules(organizationOf(request));
  }

  @Put('reglas/:name')
  @HttpCode(200)
  @RequirePermission('configuracion.gestionar')
  @ApiDoc({
    summary: 'Cambia una regla de negocio, con motivo; queda en la auditoría (setting.changed)',
    tags: ['configuración'],
    body: ruleBody,
    responses: {
      200: { description: 'Reglas', schema: ruleView },
      422: { description: 'Valor que no es una opción, o sin motivo' },
    },
  })
  setRule(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(ruleParams)) params: z.output<typeof ruleParams>,
    @Body(new ZodPipe(ruleBody)) body: z.output<typeof ruleBody>,
  ) {
    return this.settings.setRule(
      organizationOf(request),
      params.name as (typeof RULE_SETTING_NAMES)[number],
      body,
    );
  }
}
