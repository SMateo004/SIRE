import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { AttributesService } from './attributes.service.js';
import { authOf } from './products.controller.js';

// Atributos de producto que define el admin (atributo.gestionar, de organización). La clave y el tipo
// quedan fijos tras crear; cambiar o quitar pide motivo y queda en la auditoría.

const uuid = z.uuid({ message: 'Identificador inválido' });
const idParams = z.strictObject({ id: uuid });
const label = z.string().trim().min(1, 'El nombre es obligatorio').max(80);
const unitLabel = z.string().trim().min(1).max(20).nullable();
const options = z
  .array(z.string().trim().min(1, 'Un valor no puede estar vacío').max(80))
  .min(1)
  .max(50)
  .refine((list) => new Set(list.map((v) => v.toLowerCase())).size === list.length, {
    message: 'Hay valores repetidos',
  })
  .nullable();
const categoryIds = z.array(uuid).max(100);
const reason = z.string().trim().min(3, 'El motivo es obligatorio (3 letras o más)').max(500);

const common = {
  label,
  unitLabel: unitLabel.default(null),
  options: options.default(null),
  required: z.boolean().default(false),
  filterable: z.boolean().default(false),
  categoryIds: categoryIds.default([]),
};
const createBody = z.strictObject({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,62}$/, 'Minúsculas, números y guion bajo; empieza con letra'),
  dataType: z.enum(['TEXT', 'NUMBER', 'BOOLEAN', 'LIST']),
  ...common,
});
const updateBody = z.strictObject({ ...common, reason });
const deleteBody = z.strictObject({ reason });

const view = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  dataType: z.enum(['TEXT', 'NUMBER', 'BOOLEAN', 'LIST']),
  unitLabel: z.string().nullable(),
  options: z.array(z.string()).nullable(),
  required: z.boolean(),
  filterable: z.boolean(),
  categoryIds: z.array(z.string()),
  productCount: z.number(),
});

@Controller('atributos')
export class AttributesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  @RequirePermission('atributo.gestionar')
  @ApiDoc({
    summary: 'Atributos de producto con cuántos productos los usan',
    tags: ['catálogo'],
    responses: { 200: { description: 'Atributos', schema: z.array(view) } },
  })
  list(@Req() request: FastifyRequest) {
    return this.attributes.list(authOf(request).account.organizationId);
  }

  // Lectura para quien da de alta o edita productos: sin atributo.gestionar, la pantalla de producto
  // no podría dibujar los campos que el admin definió.
  @Get('definiciones')
  @RequirePermission('producto.ver')
  @ApiDoc({
    summary: 'Atributos definidos, para dibujar los campos del producto',
    tags: ['catálogo'],
    responses: { 200: { description: 'Atributos', schema: z.array(view) } },
  })
  definitions(@Req() request: FastifyRequest) {
    return this.attributes.list(authOf(request).account.organizationId);
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('atributo.gestionar')
  @ApiDoc({
    summary: 'Crea un atributo de producto',
    tags: ['catálogo'],
    body: createBody,
    responses: {
      201: { description: 'Atributo creado', schema: view },
      409: { description: 'ATTRIBUTE_EXISTS' },
      422: {
        description:
          'Lista sin valores, valores en un tipo que no es lista o categoría inexistente',
      },
    },
  })
  create(
    @Body(new ZodPipe(createBody)) body: z.output<typeof createBody>,
    @Req() request: FastifyRequest,
  ) {
    return this.attributes.create(authOf(request).account.organizationId, body);
  }

  @Put(':id')
  @RequirePermission('atributo.gestionar')
  @ApiDoc({
    summary: 'Cambia nombre, valores, obligatoriedad, filtro y categorías (no la clave ni el tipo)',
    tags: ['catálogo'],
    body: updateBody,
    responses: {
      200: { description: 'Atributo cambiado', schema: view },
      404: { description: 'No existe o es de otra organización' },
      409: { description: 'OPTION_IN_USE o CATEGORY_IN_USE' },
    },
  })
  update(
    @Param(new ZodPipe(idParams)) params: z.infer<typeof idParams>,
    @Body(new ZodPipe(updateBody)) body: z.output<typeof updateBody>,
    @Req() request: FastifyRequest,
  ) {
    const { reason: why, ...input } = body;
    return this.attributes.update(authOf(request).account.organizationId, params.id, input, why);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('atributo.gestionar')
  @ApiDoc({
    summary: 'Quita un atributo que ningún producto usa',
    tags: ['catálogo'],
    body: deleteBody,
    responses: {
      204: { description: 'Atributo quitado' },
      404: { description: 'No existe o es de otra organización' },
      409: { description: 'ATTRIBUTE_IN_USE' },
    },
  })
  async remove(
    @Param(new ZodPipe(idParams)) params: z.infer<typeof idParams>,
    @Body(new ZodPipe(deleteBody)) body: z.output<typeof deleteBody>,
    @Req() request: FastifyRequest,
  ) {
    await this.attributes.remove(authOf(request).account.organizationId, params.id, body.reason);
  }
}
