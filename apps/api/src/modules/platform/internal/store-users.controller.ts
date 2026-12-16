import { Body, Controller, Delete, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { storeAssignmentParams, storeParams, storeUserParams } from '@sisrep/shared';
import type { FastifyReply } from 'fastify';
import type { z } from 'zod';
import { PlatformRoute, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import {
  assignRoleBody,
  AUTH_BURST_LIMIT,
  createdUserResponse,
  createUserBody,
  deactivateBody,
  optionsResponse,
  passwordResetResponse,
  unassignRoleBody,
  type UserActor,
  UsersAdminService,
  usersResponse,
  userView,
} from '../../auth/index.js';
import { StoresService } from './stores.service.js';

const limited = RouteConfig({ rateLimit: AUTH_BURST_LIMIT });
const noStore = (reply: FastifyReply): void => {
  void reply.header('cache-control', 'no-store');
};
const TAGS = ['plataforma'];

// Usuarios de una tienda vistos por la plataforma (ADR-039): el mismo servicio que usa la tienda,
// con un actor que no es un usuario de ella y que sí puede dar el rol ADMIN.
@Controller('plataforma/tiendas/:storeId/usuarios')
export class StoreUsersController {
  constructor(
    private readonly stores: StoresService,
    private readonly users: UsersAdminService,
  ) {}

  private async actor(storeId: string): Promise<UserActor> {
    await this.stores.require(storeId);
    return { organizationId: storeId, userId: null, platform: true };
  }

  @Get()
  @PlatformRoute()
  @ApiDoc({
    summary: 'Usuarios de una tienda',
    tags: TAGS,
    responses: { 200: { description: 'Lista', schema: usersResponse } },
  })
  async list(@Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>) {
    return this.users.listFor(await this.actor(params.storeId));
  }

  @Get('opciones')
  @PlatformRoute()
  @ApiDoc({
    summary: 'Roles y sucursales activas de una tienda',
    tags: TAGS,
    responses: { 200: { description: 'Opciones', schema: optionsResponse } },
  })
  async options(@Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>) {
    return this.users.optionsFor(await this.actor(params.storeId));
  }

  @Post()
  @PlatformRoute()
  @limited
  @HttpCode(201)
  @ApiDoc({
    summary: 'Crea un usuario en una tienda (contraseña temporal, una sola vez)',
    tags: TAGS,
    body: createUserBody,
    responses: { 201: { description: 'Usuario', schema: createdUserResponse } },
  })
  async create(
    @Param(new ZodPipe(storeParams)) params: z.infer<typeof storeParams>,
    @Body(new ZodPipe(createUserBody)) body: z.infer<typeof createUserBody>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.users.createFor(await this.actor(params.storeId), body);
  }

  @Post(':id/deactivate')
  @PlatformRoute()
  @limited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Desactiva un usuario de una tienda',
    tags: TAGS,
    body: deactivateBody,
    responses: { 200: { description: 'Usuario', schema: userView } },
  })
  async deactivate(
    @Param(new ZodPipe(storeUserParams)) params: z.infer<typeof storeUserParams>,
    @Body(new ZodPipe(deactivateBody)) body: z.infer<typeof deactivateBody>,
  ) {
    return this.users.deactivateFor(await this.actor(params.storeId), params.id, body);
  }

  @Post(':id/reactivate')
  @PlatformRoute()
  @limited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Reactiva un usuario con una contraseña temporal nueva',
    tags: TAGS,
    responses: { 200: { description: 'Usuario', schema: createdUserResponse } },
  })
  async reactivate(
    @Param(new ZodPipe(storeUserParams)) params: z.infer<typeof storeUserParams>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.users.reactivateFor(await this.actor(params.storeId), params.id);
  }

  @Post(':id/password-reset')
  @PlatformRoute()
  @limited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Resetea la contraseña de un usuario de una tienda',
    tags: TAGS,
    responses: { 200: { description: 'Contraseña temporal', schema: passwordResetResponse } },
  })
  async resetPassword(
    @Param(new ZodPipe(storeUserParams)) params: z.infer<typeof storeUserParams>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.users.resetPasswordFor(await this.actor(params.storeId), params.id);
  }

  @Post(':id/mfa-reset')
  @PlatformRoute()
  @limited
  @HttpCode(204)
  @ApiDoc({
    summary: 'Borra el 2FA de un usuario de una tienda',
    tags: TAGS,
    responses: { 204: { description: '2FA borrado' } },
  })
  async resetMfa(@Param(new ZodPipe(storeUserParams)) params: z.infer<typeof storeUserParams>) {
    await this.users.resetMfaFor(await this.actor(params.storeId), params.id);
  }

  @Post(':id/roles')
  @PlatformRoute()
  @limited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Asigna un rol (también ADMIN)',
    tags: TAGS,
    body: assignRoleBody,
    responses: { 200: { description: 'Usuario', schema: userView } },
  })
  async assign(
    @Param(new ZodPipe(storeUserParams)) params: z.infer<typeof storeUserParams>,
    @Body(new ZodPipe(assignRoleBody)) body: z.infer<typeof assignRoleBody>,
  ) {
    return this.users.assignRoleFor(await this.actor(params.storeId), params.id, body);
  }

  @Delete(':id/roles/:assignmentId')
  @PlatformRoute()
  @limited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Quita una asignación de rol',
    tags: TAGS,
    body: unassignRoleBody,
    responses: { 200: { description: 'Usuario', schema: userView } },
  })
  async unassign(
    @Param(new ZodPipe(storeAssignmentParams)) params: z.infer<typeof storeAssignmentParams>,
    @Body(new ZodPipe(unassignRoleBody)) body: z.infer<typeof unassignRoleBody>,
  ) {
    return this.users.unassignRoleFor(
      await this.actor(params.storeId),
      params.id,
      params.assignmentId,
      body,
    );
  }
}
