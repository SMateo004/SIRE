import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import {
  branchesResponse,
  branchParams,
  branchView,
  createBranchBody,
  createdStoreResponse,
  createStoreBody,
  platformAuditQuery,
  platformAuditResponse,
  reasonBody,
  storeParams,
  storesResponse,
  storeView,
  supportResponse,
  updateBranchBody,
  updateStoreBody,
} from '@sisrep/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { PlatformRoute, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { AUTH_BURST_LIMIT, clientMeta, platformAuthOf } from '../../auth/index.js';
import { StoresService } from './stores.service.js';

const limited = RouteConfig({ rateLimit: AUTH_BURST_LIMIT });
const noStore = (reply: FastifyReply): void => {
  void reply.header('cache-control', 'no-store');
};
const TAGS = ['plataforma'];

// Tiendas, sucursales, soporte y auditoría (ADR-039). Solo el admin de plataforma; para cambiar algo,
// con el paso reciente del 2FA.
@Controller('plataforma')
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  @Get('tiendas')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Tiendas de la instalación',
    tags: TAGS,
    responses: { 200: { description: 'Lista', schema: storesResponse } },
  })
  list() {
    return this.stores.list();
  }

  @Post('tiendas')
  @PlatformRoute()
  @limited
  @HttpCode(201)
  @ApiDoc({
    summary: 'Crea una tienda con su administrador (contraseña temporal, una sola vez)',
    tags: TAGS,
    body: createStoreBody,
    responses: {
      201: { description: 'Tienda creada', schema: createdStoreResponse },
      409: { description: 'SLUG_TAKEN' },
    },
  })
  create(
    @Body(new ZodPipe(createStoreBody)) body: z.infer<typeof createStoreBody>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.stores.create(body);
  }

  @Patch('tiendas/:storeId')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Edita nombre, código o tipo de negocio',
    tags: TAGS,
    body: updateStoreBody,
    responses: {
      200: { description: 'Tienda', schema: storeView },
      404: { description: 'No existe' },
      409: { description: 'SLUG_TAKEN' },
    },
  })
  update(
    @Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>,
    @Body(new ZodPipe(updateStoreBody)) body: z.infer<typeof updateStoreBody>,
  ) {
    return this.stores.update(params.storeId, body);
  }

  @Post('tiendas/:storeId/suspend')
  @PlatformRoute()
  @HttpCode(200)
  @ApiDoc({
    summary: 'Suspende una tienda: nadie puede entrar ni operar',
    tags: TAGS,
    body: reasonBody,
    responses: { 200: { description: 'Tienda', schema: storeView } },
  })
  suspend(
    @Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>,
    @Body(new ZodPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.stores.setStatus(params.storeId, 'SUSPENDED', body.reason);
  }

  @Post('tiendas/:storeId/reactivate')
  @PlatformRoute()
  @HttpCode(200)
  @ApiDoc({
    summary: 'Reactiva una tienda suspendida',
    tags: TAGS,
    body: reasonBody,
    responses: { 200: { description: 'Tienda', schema: storeView } },
  })
  reactivate(
    @Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>,
    @Body(new ZodPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.stores.setStatus(params.storeId, 'ACTIVE', body.reason);
  }

  @Get('tiendas/:storeId/sucursales')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Sucursales de una tienda',
    tags: TAGS,
    responses: { 200: { description: 'Lista', schema: branchesResponse } },
  })
  branches(@Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>) {
    return this.stores.branches(params.storeId);
  }

  @Post('tiendas/:storeId/sucursales')
  @PlatformRoute()
  @HttpCode(201)
  @ApiDoc({
    summary: 'Crea una sucursal',
    tags: TAGS,
    body: createBranchBody,
    responses: {
      201: { description: 'Sucursal', schema: branchView },
      409: { description: 'BRANCH_CODE_TAKEN' },
    },
  })
  createBranch(
    @Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>,
    @Body(new ZodPipe(createBranchBody)) body: z.infer<typeof createBranchBody>,
  ) {
    return this.stores.createBranch(params.storeId, body);
  }

  @Patch('tiendas/:storeId/sucursales/:branchId')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Edita código o nombre de una sucursal',
    tags: TAGS,
    body: updateBranchBody,
    responses: { 200: { description: 'Sucursal', schema: branchView } },
  })
  updateBranch(
    @Param(new ZodPipe(branchParams)) params: z.infer<typeof branchParams>,
    @Body(new ZodPipe(updateBranchBody)) body: z.infer<typeof updateBranchBody>,
  ) {
    return this.stores.updateBranch(params.storeId, params.branchId, body);
  }

  @Post('tiendas/:storeId/sucursales/:branchId/deactivate')
  @PlatformRoute()
  @HttpCode(200)
  @ApiDoc({
    summary: 'Desactiva una sucursal sin stock ni transferencias abiertas',
    tags: TAGS,
    body: reasonBody,
    responses: {
      200: { description: 'Sucursal', schema: branchView },
      409: { description: 'CENTRAL_BRANCH, BRANCH_HAS_STOCK o BRANCH_HAS_OPEN_TRANSFERS' },
    },
  })
  deactivateBranch(
    @Param(new ZodPipe(branchParams)) params: z.infer<typeof branchParams>,
    @Body(new ZodPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.stores.setBranchActive(params.storeId, params.branchId, false, body.reason);
  }

  @Post('tiendas/:storeId/sucursales/:branchId/reactivate')
  @PlatformRoute()
  @HttpCode(200)
  @ApiDoc({
    summary: 'Reactiva una sucursal',
    tags: TAGS,
    body: reasonBody,
    responses: { 200: { description: 'Sucursal', schema: branchView } },
  })
  reactivateBranch(
    @Param(new ZodPipe(branchParams)) params: z.infer<typeof branchParams>,
    @Body(new ZodPipe(reasonBody)) body: z.infer<typeof reasonBody>,
  ) {
    return this.stores.setBranchActive(params.storeId, params.branchId, true, body.reason);
  }

  @Post('tiendas/:storeId/soporte')
  @PlatformRoute()
  @limited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Entra a una tienda como soporte (sesión corta con permisos de ADMIN, con motivo)',
    tags: TAGS,
    body: reasonBody,
    responses: {
      200: { description: 'Access token de tienda, sin refresh', schema: supportResponse },
      409: { description: 'ORGANIZATION_SUSPENDED' },
    },
  })
  support(
    @Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>,
    @Body(new ZodPipe(reasonBody)) body: z.infer<typeof reasonBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.stores.support(
      params.storeId,
      platformAuthOf(request).account.id,
      body.reason,
      clientMeta(request),
    );
  }

  @Get('auditoria')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Auditoría de plataforma: quién hizo qué sobre qué tienda',
    tags: TAGS,
    query: platformAuditQuery,
    responses: { 200: { description: 'Eventos', schema: platformAuditResponse } },
  })
  audit(@Query(new ZodPipe(platformAuditQuery)) query: z.infer<typeof platformAuditQuery>) {
    return this.stores.auditLog(query);
  }
}
