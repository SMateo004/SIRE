import { Controller, Get } from '@nestjs/common';
import { z } from 'zod';
import { PlatformRoute } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { SystemStatusService } from './system-status.service.js';

const nullableDate = z.string().nullable();
const response = z.object({
  generatedAt: z.string(),
  staleAfterHours: z.number(),
  verificationStaleAfterDays: z.number(),
  backup: z.object({
    state: z.enum(['ok', 'stale', 'missing', 'unconfigured']),
    lastAt: nullableDate,
    ageHours: z.number().nullable(),
  }),
  verification: z.object({
    state: z.enum(['ok', 'failed', 'stale', 'missing', 'unconfigured']),
    at: nullableDate,
  }),
  errors: z.object({
    state: z.enum(['ok', 'attention', 'unconfigured']),
    count24h: z.number(),
    lastAt: nullableDate,
  }),
});

// Los respaldos y los errores son de la instalación entera, no de una tienda: solo el admin de
// plataforma (ADR-039). Sin rutas, nombres de archivo ni claves en la respuesta.
@Controller('plataforma/sistema')
export class SystemStatusController {
  constructor(private readonly status: SystemStatusService) {}

  @Get('estado')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Estado del sistema: último respaldo, última verificación y errores recientes',
    tags: ['plataforma'],
    responses: { 200: { description: 'Estado', schema: response } },
  })
  get() {
    return this.status.status();
  }
}
