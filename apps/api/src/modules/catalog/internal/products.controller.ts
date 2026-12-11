import { Idempotent } from '../../../infra/idempotency/index.js';
import { isPositiveCostText, LOCATION_MAX_LENGTH } from '@sisrep/shared';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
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
import { UNIT_COST } from '../../inventory/index.js';
import { priceText } from '../../pricing/index.js';
import { MarginPreviewService } from '../../sales/index.js';
import { GuidedSetupService } from './guided-setup.service.js';
import { belowMinMarginError } from './margin-text.js';
import { ProductSetupService } from './product-setup.service.js';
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
  location: z.string().trim().min(1, 'La ubicación no puede estar vacía').max(LOCATION_MAX_LENGTH),
});
const locations = z.array(locationInput).max(50);
// Valores de atributos: se validan en el servidor contra attribute_definition (ADR-027 §6).
const attributeValue = z.union([z.string(), z.number(), z.boolean()]);
const attributeKey = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, 'Clave de atributo inválida');

// Stock inicial del alta en un paso: entero mayor que 0 y siempre con costo (CLAUDE.md §3).
const initialStockLine = z.strictObject({
  branchId: uuid,
  quantity: z
    .string()
    .regex(/^\d{1,11}$/, 'Cantidad entera, mayor que 0')
    .refine((value) => !/^0+$/.test(value), 'La cantidad tiene que ser mayor que 0'),
  unitCost: z
    .string()
    .regex(UNIT_COST, 'Costo con punto decimal y hasta 4 decimales')
    .refine(isPositiveCostText, 'El costo unitario tiene que ser mayor que 0'),
});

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
  // Alta en un paso (docs/informes/flujos.md §3): opcionales, en la misma transacción.
  price: priceText.optional().describe('Precio de venta aprobado; exige precio.editar'),
  initialStock: z
    .array(initialStockLine)
    .max(50)
    .refine(
      (lines) => new Set(lines.map((l) => l.branchId)).size === lines.length,
      'Una sola línea de stock inicial por sucursal',
    )
    .optional()
    .describe(
      'Stock inicial por sucursal con costo; exige stock.ajustar en la sucursal y compra.registrar_costo',
    ),
});

const marginPreviewBody = z.strictObject({
  price: priceText,
  unitCost: z.string().regex(UNIT_COST, 'Costo con punto decimal y hasta 4 decimales'),
  categoryId: uuid.nullable().optional(),
  productId: uuid.nullable().optional(),
  // Margen propio que se está escribiendo; gana sobre el guardado.
  minMargin: rateText.nullable().optional(),
});

const marginPreviewView = z.object({
  margin: z.string(),
  minMargin: z.string().nullable(),
  level: z.enum(['PRODUCT', 'CATEGORY', 'GLOBAL']).nullable(),
  belowMinimum: z.boolean(),
  taxes: z.object({ iva: z.string(), it: z.string() }),
});

// Alta guiada (docs/informes/alta-producto.md). Cantidad entera > 0; compra > 0 con hasta 4
// decimales; flete, aduana y otros en centavos, como los costos adicionales de una compra.
const positiveQuantity = z
  .string()
  .regex(/^\d{1,11}$/, 'Cantidad entera, mayor que 0')
  .refine((value) => !/^0+$/.test(value), 'La cantidad tiene que ser mayor que 0');
const purchaseCost = z
  .string()
  .regex(UNIT_COST, 'Costo con punto decimal y hasta 4 decimales')
  .refine((value) => !/^0+(\.0+)?$/.test(value), 'El costo de compra tiene que ser mayor que 0');
const extraAmount = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Importe con punto decimal y hasta 2 decimales')
  .default('0');
const guidedCost = {
  purchaseCost,
  quantity: positiveQuantity,
  freight: extraAmount,
  customs: extraAmount,
  otherCosts: extraAmount,
};

const guidedQuoteBody = z
  .strictObject({
    ...guidedCost,
    categoryId: uuid.nullable().optional(),
    minMargin: rateText.nullable().optional(),
    price: priceText.optional(),
    targetMargin: rateText.optional(),
  })
  .refine(
    (body) => (body.price === undefined) !== (body.targetMargin === undefined),
    'Indica el precio o el margen objetivo (uno de los dos)',
  );

const guidedQuoteView = z.object({
  cost: z.object({
    purchaseCost: z.string(),
    quantity: z.string(),
    extras: z.object({
      freight: z.string(),
      customs: z.string(),
      other: z.string(),
      total: z.string(),
    }),
    allocatedPerUnit: z.string(),
    unitCost: z.string(),
  }),
  price: z.string(),
  margin: z.string(),
  minMargin: z.string().nullable(),
  level: z.enum(['PRODUCT', 'CATEGORY', 'GLOBAL']).nullable(),
  belowMinimum: z.boolean(),
  taxes: z.object({ iva: z.string(), it: z.string() }),
});

// Los obligatorios del alta guiada son los mismos que bloquea la pantalla: nombre, sucursal y zona
// de la lista, cantidad inicial, costo de compra y precio final.
const guidedBody = z.strictObject({
  sku: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(200),
  brandId: optionalRef,
  categoryId: optionalRef,
  codes: codes.optional(),
  attributes: z.record(attributeKey, attributeValue).optional(),
  minMargin: rateText.nullable().optional(),
  branchId: uuid,
  location: z.string().trim().min(1, 'La ubicación es obligatoria').max(LOCATION_MAX_LENGTH),
  // [SUPUESTO] La zona se elige de la lista; una zona nueva solo con esta marca explícita.
  newZone: z.boolean().default(false),
  ...guidedCost,
  price: priceText,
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
  // Quién dio de alta el producto; null en los anteriores a la migración 0028 sin registro.
  createdBy: z.object({ id: z.string(), username: z.string() }).nullable(),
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
    userId: account.id,
  };
}

@Controller('productos')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly setup: ProductSetupService,
    private readonly guided: GuidedSetupService,
    private readonly preview: MarginPreviewService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @Idempotent()
  @RequirePermission('producto.crear')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary:
      'Da de alta un producto con sus códigos, ubicación, margen mínimo y, opcionalmente, precio aprobado y stock inicial, todo en una transacción',
    tags: ['catálogo'],
    body: createBody,
    responses: {
      201: {
        description: 'Producto creado: vendible si trae precio, si no con precio pendiente',
        schema: productView,
      },
      403: {
        description:
          'Sin producto.crear; margen mínimo o precio sin precio.editar; stock inicial sin compra.registrar_costo',
      },
      404: { description: 'Stock inicial en una sucursal sin stock.ajustar' },
      409: { description: 'El SKU o un EAN ya es de otro producto' },
      422: {
        description:
          'Datos, atributos, marca, categoría, unidad o sucursal inválidos; stock inicial sin ubicación (LOCATION_REQUIRED); precio bajo el margen mínimo con el costo del stock inicial (BELOW_MIN_MARGIN)',
      },
    },
  })
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(createBody)) body: z.output<typeof createBody>,
  ) {
    const auth = authOf(request);
    // Cada parte con su permiso, antes de abrir la transacción: sin permiso no se crea nada.
    if (body.price !== undefined && !(await this.permissions.has(auth.account, 'precio.editar'))) {
      throw new ForbiddenException();
    }
    const stock = body.initialStock ?? [];
    for (const line of stock) {
      await this.permissions.requireInBranch(auth, 'stock.ajustar', line.branchId);
    }
    if (stock.length > 0 && !(await this.permissions.has(auth.account, 'compra.registrar_costo'))) {
      throw new ForbiddenException();
    }
    const actor = await actorOf(request, this.permissions);
    if (body.price === undefined && stock.length === 0) {
      return view(await this.products.create(actor, body));
    }
    // El mismo control de margen que el alta guiada y la pantalla: con precio y costo (el del stock
    // inicial), un precio bajo el mínimo no se crea. Sin costo no hay margen que juzgar.
    if (body.price !== undefined) {
      const canSeeMargin = await this.permissions.has(auth.account, 'margen.ver');
      for (const line of stock) {
        const judged = await this.preview.preview({
          organizationId: actor.organizationId,
          price: body.price,
          unitCost: line.unitCost,
          categoryId: body.categoryId ?? null,
          productId: null,
          draftMinMargin: body.minMargin ?? null,
        });
        if (judged.belowMinimum && judged.minMargin && judged.level) {
          throw belowMinMarginError(
            body.price,
            { margin: judged.margin, minMargin: judged.minMargin, level: judged.level },
            canSeeMargin,
          );
        }
      }
    }
    const result = await this.setup.create({ ...actor, userId: auth.account.id }, body);
    return view(result.product);
  }

  @Post('vista-margen')
  @HttpCode(200)
  @RequirePermission('precio.editar')
  // Además exige margen.ver dentro del método; la declaración cubre el barrido B6-13.
  @SensitiveFields('margen.ver', ['margin', 'minMargin'])
  @ApiDoc({
    summary:
      'Margen que dejaría un precio con un costo dado, y el mínimo que aplica (producto > categoría > global)',
    tags: ['catálogo'],
    body: marginPreviewBody,
    responses: {
      200: { description: 'Vista previa, sin guardar nada', schema: marginPreviewView },
      403: { description: 'Sin precio.editar o sin margen.ver' },
    },
  })
  async marginPreview(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(marginPreviewBody)) body: z.output<typeof marginPreviewBody>,
  ): Promise<z.infer<typeof marginPreviewView>> {
    const { account } = authOf(request);
    if (!(await this.permissions.has(account, 'margen.ver'))) throw new ForbiddenException();
    return this.preview.preview({
      organizationId: account.organizationId,
      price: body.price,
      unitCost: body.unitCost,
      categoryId: body.categoryId ?? null,
      productId: body.productId ?? null,
      draftMinMargin: body.minMargin ?? null,
    });
  }

  @Post('alta-guiada/calculo')
  @HttpCode(200)
  @RequirePermission('precio.editar')
  // Además exige compra.registrar_costo y margen.ver dentro del método.
  @SensitiveFields('compra.registrar_costo', ['cost', 'purchaseCost', 'unitCost'])
  @SensitiveFields('margen.ver', ['margin', 'minMargin'])
  @ApiDoc({
    summary:
      'Alta guiada, sin guardar: costo unitario (compra + prorrateo) y precio por margen objetivo o margen por precio',
    tags: ['catálogo'],
    body: guidedQuoteBody,
    responses: {
      200: { description: 'Costo, precio y margen; nada se guarda', schema: guidedQuoteView },
      403: { description: 'Sin precio.editar, compra.registrar_costo o margen.ver' },
      422: { description: 'Datos inválidos o un margen objetivo imposible (MARGIN_UNREACHABLE)' },
    },
  })
  async guidedQuote(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(guidedQuoteBody)) body: z.output<typeof guidedQuoteBody>,
  ): Promise<z.infer<typeof guidedQuoteView>> {
    const { account } = authOf(request);
    for (const key of ['compra.registrar_costo', 'margen.ver'] as const) {
      if (!(await this.permissions.has(account, key))) throw new ForbiddenException();
    }
    return this.guided.quote(account.organizationId, {
      purchaseCost: body.purchaseCost,
      quantity: body.quantity,
      freight: body.freight,
      customs: body.customs,
      other: body.otherCosts,
      categoryId: body.categoryId ?? null,
      minMargin: body.minMargin ?? null,
      price: body.price,
      targetMargin: body.targetMargin,
    });
  }

  @Post('alta-guiada')
  @Idempotent()
  @RequirePermission('producto.crear')
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary:
      'Alta guiada: producto, precio aprobado, stock inicial con costo (compra + prorrateo) y auditoría en una transacción',
    tags: ['catálogo'],
    body: guidedBody,
    responses: {
      201: { description: 'Producto creado y vendible', schema: productView },
      403: { description: 'Sin producto.crear, precio.editar o compra.registrar_costo' },
      404: { description: 'Sucursal sin stock.ajustar' },
      409: { description: 'El SKU o un EAN ya es de otro producto' },
      422: {
        description:
          'Falta un obligatorio, la zona no está en la lista (LOCATION_NOT_LISTED) o el precio queda bajo el margen mínimo (BELOW_MIN_MARGIN)',
      },
    },
  })
  async guidedCreate(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(guidedBody)) body: z.output<typeof guidedBody>,
  ) {
    const auth = authOf(request);
    // Los mismos permisos del alta en un paso con precio y stock, antes de abrir la transacción.
    if (!(await this.permissions.has(auth.account, 'precio.editar'))) {
      throw new ForbiddenException();
    }
    await this.permissions.requireInBranch(auth, 'stock.ajustar', body.branchId);
    if (!(await this.permissions.has(auth.account, 'compra.registrar_costo'))) {
      throw new ForbiddenException();
    }
    const actor = await actorOf(request, this.permissions);
    const { otherCosts, ...rest } = body;
    const canSeeMargin = await this.permissions.has(auth.account, 'margen.ver');
    const result = await this.guided.create(
      { ...actor, userId: auth.account.id, canSeeMargin },
      { ...rest, other: otherCosts },
    );
    return view(result.product);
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
