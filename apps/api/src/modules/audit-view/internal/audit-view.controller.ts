import { Controller, Get, Query, Req, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { AuditReader } from '../../../infra/audit/index.js';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { listQuery, listResponse, optionsResponse } from './schemas.js';

const authOf = (request: FastifyRequest) => {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
};

// Solo lectura. Nunca devuelve costos, márgenes ni secretos: redact() lo vuelve a comprobar al leer.
@Controller('auditoria')
export class AuditViewController {
  constructor(private readonly audit: AuditReader) {}

  @Get()
  @RequirePermission('auditoria.ver')
  @ApiDoc({
    summary: 'Eventos de auditoría, el más nuevo primero, con filtros y paginación por cursor',
    tags: ['auditoria'],
    query: listQuery,
    responses: {
      200: { description: 'Página de eventos', schema: listResponse },
      422: { description: 'Filtro o cursor inválido' },
    },
  })
  list(
    @Query(new ZodPipe(listQuery)) query: z.infer<typeof listQuery>,
    @Req() request: FastifyRequest,
  ) {
    return this.audit.list(authOf(request).account.organizationId, query);
  }

  @Get('options')
  @RequirePermission('auditoria.ver')
  @ApiDoc({
    summary: 'Acciones, entidades y usuarios para los filtros',
    tags: ['auditoria'],
    responses: { 200: { description: 'Opciones', schema: optionsResponse } },
  })
  options(@Req() request: FastifyRequest) {
    return this.audit.options(authOf(request).account.organizationId);
  }
}
