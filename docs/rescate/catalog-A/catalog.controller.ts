import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { type Actor, CatalogService } from './catalog.service.js';

// Alta y edición del catálogo (2026-11-19). El margen mínimo es política de precios: cambiarlo pide
// precio.editar además del permiso de la ruta, y verlo pide margen.ver.

const uuid = z.uuid({ message: 'Identificador inválido' });
const idParams = z.strictObject({ id: uuid });
const nameText = z.string().trim().min(1).max(200);
// Tasa como texto, 0 ≤ m < 1 y hasta 4 decimales (margin_policy_range_ck).
const rateText = z
  .string()
  .regex(/^0(\.\d{1,4})?$/, 'Margen entre 0 y 1, con punto decimal y hasta 4 decimales');
// El SKU interno: vacío lo genera la base (SIS-0000001).
const skuText = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/, 'SKU de 1 a 40 letras, números, punto o guion');
const codeInput = z.strictObject({
  // INTERNAL es el SKU y lo mantiene la base.
  type: z.enum(['OEM', 'SUPPLIER', 'EAN', 'OTHER']),
  code: z.string().trim().min(1).max(80),
});
const locationInput = z.strictObject({
  branchId: uuid,
  location: z.string().trim().min(1).max(40),
});

const createProductBody = z.strictObject({
  name: nameText,
  sku: skuText.optional(),
  categoryId: uuid.nullable().optional(),
  brandId: uuid.nullable().optional(),
  codes: z.array(codeInput).max(50).optional(),
  locations: z.array(locationInput).max(50).optional(),
  minMargin: rateText.nullable().optional(),
});
const updateProductBody = z
  .strictObject({
    name: nameText.optional(),
    categoryId: uuid.nullable().optional(),
    brandId: uuid.nullable().optional(),
    status: z.enum(['ACTIVE', 'DISCONTINUED']).optional(),
    addCodes: z.array(codeInput).max(50).optional(),
    removeCodes: z.array(codeInput).max(50).optional(),
    locations: z.array(locationInput).max(50).optional(),
    minMargin: rateText.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Indique al menos un cambio');

const productView = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  categoryId: z.string().nullable(),
  brandId: z.string().nullable(),
  status: z.enum(['ACTIVE', 'DISCONTINUED']),
  priceStatus: z.enum(['PRICE_PENDING', 'SELLABLE']),
  codes: z.array(z.object({ type: z.string(), code: z.string() })),
  locations: z.array(z.object({ branchId: z.string(), location: z.string() })),
  minMargin: z.string().nullable().optional(),
});

const MARGIN_FIELDS = ['minMargin', 'globalMinMargin'] as const;

function authOf(request: FastifyRequest) {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
}

async function actorOf(request: FastifyRequest, permissions: PermissionService): Promise<Actor> {
  const { account } = authOf(request);
  return {
    organizationId: account.organizationId,
    userId: account.id,
    canEditMargins: await permissions.has(account, 'precio.editar'),
  };
}

@Controller('productos')
export class ProductsController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('producto.crear')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Da de alta un producto con sus códigos, ubicación inicial y margen mínimo',
    tags: ['catalogo'],
    body: createProductBody,
    responses: {
      201: { description: 'Producto creado', schema: productView },
      403: { description: 'Sin producto.crear, o margen mínimo sin precio.editar' },
      409: { description: 'SKU o código ya usado; ubicación distinta de la que tiene' },
      422: { description: 'Datos inválidos, o categoría, marca o sucursal inexistente' },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(createProductBody)) body: z.output<typeof createProductBody>,
  ) {
    return this.catalog.createProduct(await actorOf(request, this.permissions), body);
  }

  @Patch(':id')
  @RequirePermission('producto.editar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Edita nombre, categoría, marca, estado, códigos, ubicación inicial y margen mínimo',
    tags: ['catalogo'],
    body: updateProductBody,
    responses: {
      200: { description: 'Producto editado', schema: productView },
      403: { description: 'Sin producto.editar, o margen mínimo sin precio.editar' },
      404: { description: 'El producto no existe' },
      409: { description: 'Código ya usado; cambiar de ubicación es una reubicación' },
      422: { description: 'Datos inválidos' },
    },
  })
  async update(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(updateProductBody)) body: z.output<typeof updateProductBody>,
  ) {
    return this.catalog.updateProduct(await actorOf(request, this.permissions), params.id, body);
  }

  @Get(':id')
  @RequirePermission('producto.ver')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Producto con sus códigos y ubicación por sucursal',
    tags: ['catalogo'],
    responses: {
      200: { description: 'Producto', schema: productView },
      404: { description: 'El producto no existe' },
    },
  })
  async get(@Req() request: FastifyRequest, @Param(new ZodPipe(idParams)) params: { id: string }) {
    return this.catalog.getProduct(authOf(request).account.organizationId, params.id);
  }
}

const categoryBody = z.strictObject({ name: nameText, parentId: uuid.nullable().optional() });
const categoryView = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  minMargin: z.string().nullable().optional(),
});
const marginBody = z.strictObject({ minMargin: rateText.nullable() });

@Controller('categorias')
export class CategoriesController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('categoria.gestionar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Crea una categoría',
    tags: ['catalogo'],
    body: categoryBody,
    responses: {
      201: { description: 'Categoría creada', schema: categoryView },
      409: { description: 'Ya existe con ese nombre en el mismo nivel' },
      422: { description: 'Datos inválidos o categoría padre inexistente' },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(categoryBody)) body: z.output<typeof categoryBody>,
  ) {
    return this.catalog.createCategory(await actorOf(request, this.permissions), body);
  }

  @Get()
  @RequirePermission('producto.ver')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Categorías de la organización, con su margen mínimo',
    tags: ['catalogo'],
    responses: { 200: { description: 'Categorías', schema: z.array(categoryView) } },
  })
  async list(@Req() request: FastifyRequest) {
    return this.catalog.listCategories(authOf(request).account.organizationId);
  }

  @Put(':id/margen-minimo')
  @RequirePermission('precio.editar')
  @ApiDoc({
    summary: 'Fija o quita (null) el margen mínimo de la categoría',
    tags: ['catalogo'],
    body: marginBody,
    responses: {
      200: { description: 'Margen mínimo de la categoría' },
      404: { description: 'La categoría no existe' },
      422: { description: 'Margen inválido' },
    },
  })
  async setMargin(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(marginBody)) body: z.output<typeof marginBody>,
  ) {
    return this.catalog.setCategoryMargin(
      await actorOf(request, this.permissions),
      params.id,
      body.minMargin,
    );
  }
}

const brandBody = z.strictObject({ name: nameText });
const brandView = z.object({ id: z.string(), name: z.string() });

@Controller('marcas')
export class BrandsController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('marca.gestionar')
  @ApiDoc({
    summary: 'Crea una marca de repuesto',
    tags: ['catalogo'],
    body: brandBody,
    responses: {
      201: { description: 'Marca creada', schema: brandView },
      409: { description: 'Ya existe con ese nombre' },
      422: { description: 'Datos inválidos' },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(brandBody)) body: z.output<typeof brandBody>,
  ) {
    return this.catalog.createBrand(await actorOf(request, this.permissions), body.name);
  }

  @Get()
  @RequirePermission('producto.ver')
  @ApiDoc({
    summary: 'Marcas de la organización',
    tags: ['catalogo'],
    responses: { 200: { description: 'Marcas', schema: z.array(brandView) } },
  })
  async list(@Req() request: FastifyRequest) {
    return this.catalog.listBrands(authOf(request).account.organizationId);
  }
}

const switchBody = z.strictObject({ belowMarginRequiresAuthorization: z.boolean() });
const marginSettingsView = z.object({
  globalMinMargin: z.string().nullable().optional(),
  belowMarginRequiresAuthorization: z.boolean(),
});

@Controller('configuracion')
export class MarginSettingsController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('margen')
  @RequirePermission('margen.ver')
  @ApiDoc({
    summary: 'Margen mínimo global y si vender por debajo exige autorización',
    tags: ['configuracion'],
    responses: { 200: { description: 'Configuración del margen', schema: marginSettingsView } },
  })
  async get(@Req() request: FastifyRequest) {
    return this.catalog.marginSettings(authOf(request).account.organizationId);
  }

  @Put('margen-global')
  @HttpCode(200)
  @RequirePermission('precio.editar')
  @ApiDoc({
    summary: 'Fija o quita (null) el margen mínimo global',
    tags: ['configuracion'],
    body: marginBody,
    responses: {
      200: { description: 'Configuración del margen', schema: marginSettingsView },
      422: { description: 'Margen inválido' },
    },
  })
  async setGlobal(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(marginBody)) body: z.output<typeof marginBody>,
  ) {
    return this.catalog.setGlobalMargin(await actorOf(request, this.permissions), body.minMargin);
  }

  // El interruptor es configuración de la organización, no política de precios [SUPUESTO V-20].
  @Put('alerta-margen')
  @HttpCode(200)
  @RequirePermission('configuracion.gestionar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Enciende o apaga la autorización para vender por debajo del margen mínimo',
    tags: ['configuracion'],
    body: switchBody,
    responses: {
      200: { description: 'Configuración del margen', schema: marginSettingsView },
      422: { description: 'Valor inválido' },
    },
  })
  async setSwitch(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(switchBody)) body: z.output<typeof switchBody>,
  ) {
    return this.catalog.setBelowMarginSwitch(
      await actorOf(request, this.permissions),
      body.belowMarginRequiresAuthorization,
    );
  }
}
