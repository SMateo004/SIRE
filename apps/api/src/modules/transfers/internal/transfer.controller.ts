import { Idempotent } from '../../../infra/idempotency/index.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import {
  cancelBody,
  listQuery,
  receiveBody,
  requestBody,
  resolveBody,
  sendBody,
  TRANSFER_COST_FIELDS,
  transferListResponse,
  transferParams,
  transferView,
} from './schemas.js';
import { TransferService } from './transfer.service.js';

const authOf = (request: FastifyRequest) => {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
};

// Cada acción pide su permiso en la sucursal que le toca: solicitar y recibir, en el destino;
// enviar, en el origen. El guard mira la sucursal activa y el servicio la del recurso. Los costos
// solo viajan con producto.ver_costo.
@Controller('transferencias')
export class TransferController {
  constructor(private readonly transfers: TransferService) {}

  @Post()
  @Idempotent()
  @HttpCode(201)
  @RequirePermission('transferencia.solicitar')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary: 'Solicitar mercadería de otra sucursal (la que pide es el destino)',
    tags: ['transferencias'],
    body: requestBody,
    responses: {
      201: { description: 'Transferencia solicitada', schema: transferView },
      404: { description: 'Sucursal o producto inexistentes, o sin transferencia.solicitar' },
      422: { description: 'Mismo origen y destino, o un producto repetido' },
    },
  })
  request(
    @Body(new ZodPipe(requestBody)) body: z.infer<typeof requestBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.request(authOf(request), body);
  }

  @Get()
  @RequirePermission('transferencia.ver')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary: 'Transferencias de las sucursales que el usuario puede ver, la más nueva primero',
    tags: ['transferencias'],
    query: listQuery,
    responses: { 200: { description: 'Lista paginada', schema: transferListResponse } },
  })
  list(
    @Query(new ZodPipe(listQuery)) query: z.infer<typeof listQuery>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.list(authOf(request), query);
  }

  @Get(':id')
  @RequirePermission('transferencia.ver')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary: 'Una transferencia con sus líneas, diferencias y qué puede hacer quien pregunta',
    tags: ['transferencias'],
    responses: {
      200: { description: 'La transferencia', schema: transferView },
      404: { description: 'No existe o no la puede ver' },
    },
  })
  get(
    @Param(new ZodPipe(transferParams)) params: z.infer<typeof transferParams>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.get(authOf(request), params.id);
  }

  @Post(':id/enviar')
  @Idempotent()
  @HttpCode(200)
  @RequirePermission('transferencia.enviar')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary:
      'Enviar: sale del origen al costo promedio y queda en tránsito en el destino (no vendible)',
    tags: ['transferencias'],
    body: sendBody,
    responses: {
      200: { description: 'Transferencia enviada', schema: transferView },
      404: { description: 'No existe o sin transferencia.enviar en el origen' },
      409: { description: 'Estado incorrecto (TRANSFER_INVALID_STATE) o stock insuficiente' },
      422: { description: 'Más de lo pedido (SENT_EXCEEDS_REQUESTED)' },
    },
  })
  send(
    @Param(new ZodPipe(transferParams)) params: z.infer<typeof transferParams>,
    @Body(new ZodPipe(sendBody)) body: z.infer<typeof sendBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.send(authOf(request), params.id, body);
  }

  @Post(':id/recibir')
  @Idempotent()
  @HttpCode(200)
  @RequirePermission('transferencia.recibir')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary:
      'Recibir: entra en la zona del destino con el costo del envío; lo que falta queda como diferencia pendiente',
    tags: ['transferencias'],
    body: receiveBody,
    responses: {
      200: {
        description: 'Transferencia recibida (completa o con diferencia)',
        schema: transferView,
      },
      404: { description: 'No existe o sin transferencia.recibir en el destino' },
      409: { description: 'Estado incorrecto o ubicación distinta (LOCATION_MISMATCH)' },
      422: {
        description:
          'Más de lo enviado, falta el motivo de la diferencia, ubicación requerida o desconocida',
      },
    },
  })
  receive(
    @Param(new ZodPipe(transferParams)) params: z.infer<typeof transferParams>,
    @Body(new ZodPipe(receiveBody)) body: z.infer<typeof receiveBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.receive(authOf(request), params.id, body);
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @RequirePermission('transferencia.cancelar')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary: 'Cancelar con motivo, solo antes del envío',
    tags: ['transferencias'],
    body: cancelBody,
    responses: {
      200: { description: 'Transferencia cancelada', schema: transferView },
      404: { description: 'No existe o sin transferencia.cancelar' },
      409: { description: 'Ya se envió: no se puede cancelar (TRANSFER_INVALID_STATE)' },
    },
  })
  cancel(
    @Param(new ZodPipe(transferParams)) params: z.infer<typeof transferParams>,
    @Body(new ZodPipe(cancelBody)) body: z.infer<typeof cancelBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.cancel(authOf(request), params.id, body);
  }

  @Post(':id/diferencia')
  @HttpCode(200)
  @RequirePermission('transferencia.resolver')
  @SensitiveFields('producto.ver_costo', TRANSFER_COST_FIELDS)
  @ApiDoc({
    summary:
      'Resolver la diferencia de una línea: reponer al origen, dar de baja (pérdida al costo) o reclamar (queda pendiente con nota)',
    tags: ['transferencias'],
    body: resolveBody,
    responses: {
      200: { description: 'Transferencia con la resolución registrada', schema: transferView },
      404: {
        description: 'No existe o sin transferencia.resolver (y, según la acción, stock.ajustar)',
      },
      409: {
        description:
          'Estado incorrecto (TRANSFER_INVALID_STATE) o sin diferencia pendiente (NO_PENDING_DIFFERENCE)',
      },
      422: { description: 'Más de lo pendiente (RESOLVE_EXCEEDS_PENDING) o motivo faltante' },
    },
  })
  resolve(
    @Param(new ZodPipe(transferParams)) params: z.infer<typeof transferParams>,
    @Body(new ZodPipe(resolveBody)) body: z.infer<typeof resolveBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.transfers.resolveDifference(authOf(request), params.id, body);
  }
}
