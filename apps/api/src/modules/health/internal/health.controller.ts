import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DatabaseHealth } from '../../../infra/database/index.js';
import { Public } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';

const liveResponse = z.object({ status: z.literal('ok') });
const readyResponse = z.object({
  status: z.enum(['ok', 'unavailable']),
  checks: z.object({ database: z.enum(['up', 'down']) }),
});

// La usan la infraestructura y Compose: no exige token.
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseHealth) {}

  @Get('live')
  @ApiDoc({
    summary: 'El proceso está vivo',
    tags: ['health'],
    responses: { 200: { description: 'Vivo', schema: liveResponse } },
  })
  live(): z.infer<typeof liveResponse> {
    return { status: 'ok' };
  }

  // Sin datos internos: solo up/down por dependencia.
  @Get('ready')
  @ApiDoc({
    summary: 'La API puede atender (base de datos disponible)',
    tags: ['health'],
    responses: {
      200: { description: 'Lista', schema: readyResponse },
      503: { description: 'Alguna dependencia no responde', schema: readyResponse },
    },
  })
  async ready(
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.infer<typeof readyResponse>> {
    const databaseUp = await this.database.isUp();
    if (!databaseUp) {
      void reply.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return {
      status: databaseUp ? 'ok' : 'unavailable',
      checks: { database: databaseUp ? 'up' : 'down' },
    };
  }
}
