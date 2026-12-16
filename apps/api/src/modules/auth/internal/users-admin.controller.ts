import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { AUTH_BURST_LIMIT, authOf } from './auth.controller.js';
import {
  assignmentParams,
  assignRoleBody,
  unassignRoleBody,
  createdUserResponse,
  createUserBody,
  deactivateBody,
  optionsResponse,
  roleParams,
  rolePermissionsBody,
  rolesResponse,
  userParams,
  usersResponse,
  userView,
} from './users-admin.schemas.js';
import { UsersAdminService } from './users-admin.service.js';

// Solo ADMIN (lo exige el servicio) y, para cambiar algo, con el paso reciente del 2FA. Las altas y la
// reactivación llevan la contraseña temporal: Cache-Control: no-store y una sola vez.
const limited = RouteConfig({ rateLimit: AUTH_BURST_LIMIT });
const STEP_UP = { description: 'Sin paso reciente (STEP_UP_REQUIRED) o no es ADMIN' };

const noStore = (reply: FastifyReply): void => {
  void reply.header('cache-control', 'no-store');
};

@Controller('users')
export class UsersAdminController {
  constructor(private readonly users: UsersAdminService) {}

  @Get()
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary: 'Usuarios de la organización con sus roles y qué se puede hacer con cada uno',
    tags: ['users'],
    responses: { 200: { description: 'Lista', schema: usersResponse }, 403: STEP_UP },
  })
  list(@Req() request: FastifyRequest) {
    return this.users.list(authOf(request));
  }

  @Get('options')
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary: 'Roles y sucursales activas para el formulario de alta',
    tags: ['users'],
    responses: { 200: { description: 'Opciones', schema: optionsResponse } },
  })
  options(@Req() request: FastifyRequest) {
    return this.users.options(authOf(request));
  }

  @Post()
  @HttpCode(201)
  @limited
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary: 'Crea un usuario con una contraseña temporal que se muestra una sola vez',
    tags: ['users'],
    body: createUserBody,
    responses: {
      201: { description: 'Usuario creado y contraseña temporal', schema: createdUserResponse },
      403: STEP_UP,
      409: { description: 'USERNAME_TAKEN o ADMIN_ROLE_CONSOLE_ONLY' },
      422: { description: 'Sucursal faltante, sobrante o inexistente' },
    },
  })
  async create(
    @Body(new ZodPipe(createUserBody)) body: z.infer<typeof createUserBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.users.create(authOf(request), body);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @limited
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary: 'Desactiva un usuario y cierra sus sesiones; nunca a uno mismo ni al último ADMIN',
    tags: ['users'],
    body: deactivateBody,
    responses: {
      200: { description: 'Usuario desactivado', schema: userView },
      403: STEP_UP,
      404: { description: 'No existe o es de otra organización' },
      409: { description: 'CANNOT_DEACTIVATE_SELF, LAST_ADMIN o USER_ALREADY_DISABLED' },
    },
  })
  deactivate(
    @Param(new ZodPipe(userParams)) params: z.infer<typeof userParams>,
    @Body(new ZodPipe(deactivateBody)) body: z.infer<typeof deactivateBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.users.deactivate(authOf(request), params.id, body);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @limited
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary: 'Reactiva un usuario con una contraseña temporal nueva, que se muestra una sola vez',
    tags: ['users'],
    responses: {
      200: { description: 'Usuario reactivado y contraseña temporal', schema: createdUserResponse },
      403: STEP_UP,
      404: { description: 'No existe o es de otra organización' },
      409: { description: 'USER_NOT_DISABLED' },
    },
  })
  async reactivate(
    @Param(new ZodPipe(userParams)) params: z.infer<typeof userParams>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return this.users.reactivate(authOf(request), params.id);
  }

  @Post(':id/roles')
  @HttpCode(200)
  @limited
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary:
      'Asigna un rol (en una sucursal si el rol es de sucursal); el rol ADMIN solo por consola',
    tags: ['users'],
    body: assignRoleBody,
    responses: {
      200: { description: 'Usuario con sus roles', schema: userView },
      403: STEP_UP,
      404: { description: 'Usuario o rol inexistentes' },
      409: { description: 'ALREADY_ASSIGNED o ADMIN_ROLE_CONSOLE_ONLY' },
      422: { description: 'Sucursal faltante, sobrante o inexistente' },
    },
  })
  assign(
    @Param(new ZodPipe(userParams)) params: z.infer<typeof userParams>,
    @Body(new ZodPipe(assignRoleBody)) body: z.infer<typeof assignRoleBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.users.assignRole(authOf(request), params.id, body);
  }

  @Delete(':id/roles/:assignmentId')
  @HttpCode(200)
  @limited
  @RequirePermission('usuario.gestionar')
  @ApiDoc({
    summary:
      'Quita una asignación de rol, con motivo; nunca el ADMIN propio ni el del último ADMIN',
    tags: ['users'],
    body: unassignRoleBody,
    responses: {
      200: { description: 'Usuario con sus roles', schema: userView },
      403: STEP_UP,
      404: { description: 'Usuario o asignación inexistentes' },
      409: { description: 'CANNOT_DEGRADE_SELF o LAST_ADMIN' },
    },
  })
  unassign(
    @Param(new ZodPipe(assignmentParams)) params: z.infer<typeof assignmentParams>,
    @Body(new ZodPipe(unassignRoleBody)) body: z.infer<typeof unassignRoleBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.users.unassignRole(authOf(request), params.id, params.assignmentId, body);
  }
}

@Controller('roles')
export class RolesAdminController {
  constructor(private readonly users: UsersAdminService) {}

  @Get()
  @RequirePermission('rol.gestionar')
  @ApiDoc({
    summary: 'Matriz de permisos por rol (el rol ADMIN aparece bloqueado)',
    tags: ['roles'],
    responses: { 200: { description: 'Roles y catálogo de permisos', schema: rolesResponse } },
  })
  list(@Req() request: FastifyRequest) {
    return this.users.roles(authOf(request));
  }

  @Put(':id/permissions')
  @HttpCode(200)
  @limited
  @RequirePermission('rol.gestionar')
  @ApiDoc({
    summary: 'Reemplaza los permisos de un rol que no es ADMIN, con motivo y paso reciente',
    tags: ['roles'],
    body: rolePermissionsBody,
    responses: {
      200: { description: 'Matriz actualizada', schema: rolesResponse },
      403: STEP_UP,
      404: { description: 'El rol no existe' },
      409: { description: 'ROLE_LOCKED: el rol ADMIN no se edita aquí' },
      422: { description: 'Permiso inexistente o de organización en un rol de sucursal' },
    },
  })
  setPermissions(
    @Param(new ZodPipe(roleParams)) params: z.infer<typeof roleParams>,
    @Body(new ZodPipe(rolePermissionsBody)) body: z.infer<typeof rolePermissionsBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.users.setRolePermissions(authOf(request), params.id, body);
  }
}
