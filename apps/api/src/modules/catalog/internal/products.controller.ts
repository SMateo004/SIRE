import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { type ProductRecord, ProductsService } from './products.service.js';

// Alta, edición y consulta de un producto (ADR-027). Ninguna respuesta trae costo: el costo es del
// kardex y se ve con producto.ver_costo en las rutas de inventario.

const idParams = z.strictObject({ id: z.uuid({ message: 'Identificador inválido' }) });
const optionalRef = z.uuid({ message: 'Identificador inválido' }).nullable().optional();

const codeInput = z.strictObject({
  // INTERNAL no: el código interno es el SKU y lo registra la base (ADR-027 §1).
  type: z.enum(['OEM', 'SUPPLIER', 'EAN', 'OTHER']),
  code: z.string().trim().min(1, 'El código no puede estar vacío').max(64),
});
const codes = z.array(codeInput).max(30, 'Hasta 30 códigos por producto');
// Valores de atributos: se validan en el servidor contra attribute_definition (ADR-027 §6).
const attributeValue = z.union([z.string(), z.number(), z.boolean()]);
const attributeKey = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, 'Clave de atributo inválida');

const createBody = z.strictObject({
  // Vacío u omitido: lo genera la base con el formato SIS-0000001 (decisiones 13 y 19).
  sku: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(200),
  brandId: optionalRef,
  categoryId: optionalRef,
  unitId: optionalRef,
  codes: codes.optional(),
  attributes: z.record(attributeKey, attributeValue).optional(),
});

const updateBody = z
  .strictObject({
    name: z.string().trim().min(1, 'El nombre es obligatorio').max(200).optional(),
    brandId: optionalRef,
    categoryId: optionalRef,
    unitId: optionalRef,
    status: z.enum(['ACTIVE', 'DISCONTINUED']).optional(),
    codes: codes.optional(),
    // null quita el atributo.
    attributes: z.record(attributeKey, attributeValue.nullable()).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    (body) => Object.keys(body).some((key) => key !== 'reason'),
    'Indica al menos un campo para cambiar',
  );

const productView = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  brandId: z.string().nullable(),
  categoryId: z.string().nullable(),
  unitId: z.string().nullable(),
  status: z.enum(['ACTIVE', 'DISCONTINUED']),
  priceStatus: z.enum(['PRICE_PENDING', 'SELLABLE']),
  attributes: z.record(z.string(), attributeValue),
  codes: z.array(z.object({ type: z.string(), code: z.string() })),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const view = (record: ProductRecord): z.infer<typeof productView> => ({
  ...record,
  createdAt: record.createdAt.toISOString(),
  updatedAt: record.updatedAt.toISOString(),
});

function authOf(request: FastifyRequest) {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
}

@Controller('productos')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Post()
  @RequirePermission('producto.crear')
  @ApiDoc({
    summary: 'Da de alta un producto; sin SKU, la base genera uno (SIS-0000001)',
    tags: ['catálogo'],
    body: createBody,
    responses: {
      201: { description: 'Producto creado, con precio pendiente', schema: productView },
      403: { description: 'Sin producto.crear' },
      409: { description: 'El SKU o un EAN ya es de otro producto' },
      422: { description: 'Datos o atributos inválidos' },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(createBody)) body: z.output<typeof createBody>,
  ) {
    return view(
      await this.products.create({
        organizationId: authOf(request).account.organizationId,
        ...body,
      }),
    );
  }

  @Patch(':id')
  @RequirePermission('producto.editar')
  @ApiDoc({
    summary: 'Edita un producto: nombre, marca, categoría, unidad, estado, códigos y atributos',
    tags: ['catálogo'],
    body: updateBody,
    responses: {
      200: { description: 'Producto editado', schema: productView },
      403: { description: 'Sin producto.editar' },
      404: { description: 'El producto no existe' },
      409: { description: 'Un EAN ya es de otro producto' },
      422: { description: 'Datos o atributos inválidos' },
    },
  })
  async update(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(updateBody)) body: z.output<typeof updateBody>,
  ) {
    return view(
      await this.products.update({
        organizationId: authOf(request).account.organizationId,
        productId: params.id,
        ...body,
      }),
    );
  }

  @Get(':id')
  @RequirePermission('producto.ver')
  @ApiDoc({
    summary: 'Un producto con sus códigos y atributos, sin costos',
    tags: ['catálogo'],
    responses: {
      200: { description: 'Producto', schema: productView },
      404: { description: 'El producto no existe' },
    },
  })
  async get(@Req() request: FastifyRequest, @Param(new ZodPipe(idParams)) params: { id: string }) {
    return view(await this.products.get(authOf(request).account.organizationId, params.id));
  }
}
