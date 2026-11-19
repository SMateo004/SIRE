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
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { type Actor, type ProductRecord, ProductsService } from './products.service.js';

// Alta, edición y consulta de un producto (ADR-027). Ninguna respuesta trae costo: el costo es del
// kardex y se ve con producto.ver_costo en las rutas de inventario. El margen mínimo solo viaja con
// margen.ver, y cambiarlo pide además precio.editar.

// [SUPUESTO P-8] El interruptor de la alerta también viaja solo con margen.ver: su nombre cae en el
// barrido de campos de margen (B6-13) y no se renombra para esquivarlo.
export const MARGIN_FIELDS = [
  'minMargin',
  'globalMinMargin',
  'belowMarginRequiresAuthorization',
] as const;

const uuid = z.uuid({ message: 'Identificador inválido' });
const idParams = z.strictObject({ id: uuid });
const optionalRef = uuid.nullable().optional();
// Tasa como texto, 0 ≤ m < 1 y hasta 4 decimales (margin_policy_range_ck).
export const rateText = z
  .string()
  .regex(/^0(\.\d{1,4})?$/, 'Margen entre 0 y 1, con punto decimal y hasta 4 decimales');

const codeInput = z.strictObject({
  // INTERNAL no: el código interno es el SKU y lo registra la base (ADR-027 §1).
  type: z.enum(['OEM', 'SUPPLIER', 'EAN', 'OTHER']),
  code: z.string().trim().min(1, 'El código no puede estar vacío').max(64),
});
const codes = z.array(codeInput).max(30, 'Hasta 30 códigos por vez');
const locationInput = z.strictObject({
  branchId: uuid,
  location: z.string().trim().min(1, 'La ubicación no puede estar vacía').max(40),
});
const locations = z.array(locationInput).max(50);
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
  locations: locations.optional(),
  minMargin: rateText.nullable().optional(),
});

const updateBody = z
  .strictObject({
    name: z.string().trim().min(1, 'El nombre es obligatorio').max(200).optional(),
    brandId: optionalRef,
    categoryId: optionalRef,
    unitId: optionalRef,
    status: z.enum(['ACTIVE', 'DISCONTINUED']).optional(),
    addCodes: codes.optional(),
    removeCodes: codes.optional(),
    // null quita el atributo.
    attributes: z.record(attributeKey, attributeValue.nullable()).optional(),
    locations: locations.optional(),
    // null quita el margen propio del producto.
    minMargin: rateText.nullable().optional(),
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
  locations: z.array(z.object({ branchId: z.string(), location: z.string() })),
  // Solo con margen.ver.
  minMargin: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const view = (record: ProductRecord): z.infer<typeof productView> => ({
  ...record,
  createdAt: record.createdAt.toISOString(),
  updatedAt: record.updatedAt.toISOString(),
});

export function authOf(request: FastifyRequest) {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
}

export async function actorOf(
  request: FastifyRequest,
  permissions: PermissionService,
): Promise<Actor> {
  const { account } = authOf(request);
  return {
    organizationId: account.organizationId,
    canEditMargins: await permissions.has(account, 'precio.editar'),
  };
}

@Controller('productos')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('producto.crear')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Da de alta un producto con sus códigos, ubicación inicial y margen mínimo',
    tags: ['catálogo'],
    body: createBody,
    responses: {
      201: { description: 'Producto creado, con precio pendiente', schema: productView },
      403: { description: 'Sin producto.crear, o margen mínimo sin precio.editar' },
      409: { description: 'El SKU o un EAN ya es de otro producto' },
      422: { description: 'Datos, atributos, marca, categoría, unidad o sucursal inválidos' },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(createBody)) body: z.output<typeof createBody>,
  ) {
    return view(await this.products.create(await actorOf(request, this.permissions), body));
  }

  @Patch(':id')
  @RequirePermission('producto.editar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary:
      'Edita nombre, marca, categoría, unidad, estado, atributos, códigos, ubicación inicial y margen',
    tags: ['catálogo'],
    body: updateBody,
    responses: {
      200: { description: 'Producto editado', schema: productView },
      403: { description: 'Sin producto.editar, o margen mínimo sin precio.editar' },
      404: { description: 'El producto no existe' },
      409: { description: 'Un EAN ya es de otro producto; cambiar de ubicación es reubicar' },
      422: { description: 'Datos inválidos, o un código que el producto no tiene' },
    },
  })
  async update(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(updateBody)) body: z.output<typeof updateBody>,
  ) {
    return view(
      await this.products.update(await actorOf(request, this.permissions), params.id, body),
    );
  }

  @Get(':id')
  @RequirePermission('producto.ver')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Un producto con sus códigos, atributos y ubicación por sucursal, sin costos',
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
