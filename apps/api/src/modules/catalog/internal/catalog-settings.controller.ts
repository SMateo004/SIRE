import { Body, Controller, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { CatalogSettingsService } from './catalog-settings.service.js';
import { actorOf, authOf, MARGIN_FIELDS, rateText } from './products.controller.js';

// Categorías, marcas, margen mínimo por categoría y global, y el interruptor de la alerta de
// margen. El margen solo viaja con margen.ver; cambiarlo pide precio.editar.

const uuid = z.uuid({ message: 'Identificador inválido' });
const idParams = z.strictObject({ id: uuid });
const nameText = z.string().trim().min(1, 'El nombre es obligatorio').max(200);
const marginBody = z.strictObject({ minMargin: rateText.nullable() });

const categoryBody = z.strictObject({ name: nameText, parentId: uuid.nullable().optional() });
const categoryView = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  minMargin: z.string().nullable().optional(),
});

@Controller('categorias')
export class CategoriesController {
  constructor(
    private readonly settings: CatalogSettingsService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('categoria.gestionar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Crea una categoría de primer o segundo nivel',
    tags: ['catálogo'],
    body: categoryBody,
    responses: {
      201: { description: 'Categoría creada', schema: categoryView },
      409: { description: 'Ya existe con ese nombre en el mismo nivel' },
      422: { description: 'Datos inválidos, padre inexistente o tercer nivel' },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(categoryBody)) body: z.output<typeof categoryBody>,
  ) {
    return this.settings.createCategory(await actorOf(request, this.permissions), body);
  }

  @Get()
  @RequirePermission('producto.ver')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Categorías de la organización, con su margen mínimo',
    tags: ['catálogo'],
    responses: { 200: { description: 'Categorías', schema: z.array(categoryView) } },
  })
  async list(@Req() request: FastifyRequest) {
    return this.settings.listCategories(authOf(request).account.organizationId);
  }

  @Put(':id/margen-minimo')
  @RequirePermission('precio.editar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Fija o quita (null) el margen mínimo de la categoría',
    tags: ['catálogo'],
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
    return this.settings.setCategoryMargin(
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
    private readonly settings: CatalogSettingsService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('marca.gestionar')
  @ApiDoc({
    summary: 'Crea una marca de repuesto',
    tags: ['catálogo'],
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
    return this.settings.createBrand(await actorOf(request, this.permissions), body.name);
  }

  @Get()
  @RequirePermission('producto.ver')
  @ApiDoc({
    summary: 'Marcas de la organización',
    tags: ['catálogo'],
    responses: { 200: { description: 'Marcas', schema: z.array(brandView) } },
  })
  async list(@Req() request: FastifyRequest) {
    return this.settings.listBrands(authOf(request).account.organizationId);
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
    private readonly settings: CatalogSettingsService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('margen')
  @RequirePermission('margen.ver')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Margen mínimo global y si vender por debajo del mínimo pide autorización',
    tags: ['configuración'],
    responses: { 200: { description: 'Configuración del margen', schema: marginSettingsView } },
  })
  async get(@Req() request: FastifyRequest) {
    return this.settings.marginSettings(authOf(request).account.organizationId);
  }

  @Put('margen-global')
  @HttpCode(200)
  @RequirePermission('precio.editar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Fija o quita (null) el margen mínimo global',
    tags: ['configuración'],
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
    return this.settings.setGlobalMargin(await actorOf(request, this.permissions), body.minMargin);
  }

  // El interruptor es configuración de la organización, no política de precios [SUPUESTO V-20].
  @Put('alerta-margen')
  @HttpCode(200)
  @RequirePermission('configuracion.gestionar')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Enciende o apaga la autorización para vender por debajo del margen mínimo',
    tags: ['configuración'],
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
    return this.settings.setBelowMarginSwitch(
      await actorOf(request, this.permissions),
      body.belowMarginRequiresAuthorization,
    );
  }
}
