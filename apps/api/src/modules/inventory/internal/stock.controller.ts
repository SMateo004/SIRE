import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Database } from '@sisrep/db';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import {
  PublicHttpError,
  RequirePermission,
  SensitiveFields,
  ValidationError,
  ZodPipe,
} from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import {
  adjustmentBody,
  adjustmentResponse,
  kardexParams,
  kardexQuery,
  kardexResponse,
  stockQuery,
  relocationBody,
  relocationResponse,
  zonesQuery,
  zonesResponse,
  stockResponse,
} from './schemas.js';
import { decodeStockPageCursor } from './stock-cursor.js';
import { StockService, stockFilterPrint } from './stock.service.js';

// Costos: el interceptor quita estos campos de toda respuesta si el usuario no tiene
// producto.ver_costo (ADR-006 §4). No viajan ni en nulo.
const COST_FIELDS = ['averageCost', 'unitCost'] as const;

const authOf = (request: FastifyRequest) => {
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
};

@Controller('stock')
export class StockController {
  constructor(
    private readonly stock: StockService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Get('ubicaciones')
  @RequirePermission('producto.ver')
  @ApiDoc({
    summary: 'Zonas de una sucursal y cuántos productos hay en cada una (para elegir ubicación)',
    tags: ['inventario'],
    query: zonesQuery,
    responses: { 200: { description: 'Zonas por código', schema: zonesResponse } },
  })
  async zones(
    @Query(new ZodPipe(zonesQuery)) query: z.infer<typeof zonesQuery>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof zonesResponse>> {
    const { account } = authOf(request);
    return { items: await this.stock.listZones(account.organizationId, query.branchId) };
  }

  @Get()
  @RequirePermission('stock.ver')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary: 'Stock por producto y sucursal, con su ubicación',
    tags: ['inventario'],
    query: stockQuery,
    responses: {
      200: {
        description: 'Saldos de las sucursales que el usuario puede ver',
        schema: stockResponse,
      },
      404: { description: 'La sucursal no existe o el usuario no la puede ver' },
    },
  })
  async list(
    @Query(new ZodPipe(stockQuery)) query: z.infer<typeof stockQuery>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof stockResponse>> {
    const auth = authOf(request);
    const organizationId = auth.account.organizationId;
    // Con producto no se pagina [SUPUESTO IC-18].
    if (query.productId && (query.cursor !== undefined || query.limit !== undefined)) {
      throw new ValidationError([
        { path: 'cursor', message: 'Con productId no hay paginación: sin cursor ni limit' },
      ]);
    }
    const after = query.cursor === undefined ? null : decodeStockPageCursor(query.cursor);
    // Un cursor de otro orden o de otros filtros tampoco vale: la página siguiente sería otra lista.
    const stale =
      after !== null &&
      (after.sort !== (query.sort ?? 'product') ||
        after.dir !== (query.dir ?? 'asc') ||
        after.filter !== stockFilterPrint(query));
    if (query.cursor !== undefined && (after === null || stale)) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_CURSOR',
        'El cursor no es válido: vuelva a pedir la primera página.',
      );
    }
    let branchIds: string[];
    if (query.branchId) {
      await this.permissions.requireInBranch(auth, 'stock.ver', query.branchId);
      branchIds = [query.branchId];
    } else {
      branchIds = [];
      for (const b of await this.stock.activeBranches(organizationId)) {
        if (await this.permissions.has(auth.account, 'stock.ver', b.id)) branchIds.push(b.id);
      }
    }
    return this.stock.listStock(organizationId, branchIds, {
      productId: query.productId,
      ...(query.limit === undefined ? {} : { limit: query.limit }),
      after,
      q: query.q,
      location: query.location,
      inStock: query.inStock,
      sort: query.sort,
      dir: query.dir,
    });
  }

  @Post('reubicaciones')
  @RequirePermission('stock.reubicar')
  @HttpCode(201)
  @ApiDoc({
    summary:
      'Reubica un producto en otra zona de la sucursal (D-07): con stock, dos movimientos RELOCATION en el kardex; siempre auditada',
    tags: ['inventario'],
    body: relocationBody,
    responses: {
      201: { description: 'Producto reubicado', schema: relocationResponse },
      404: {
        description:
          'El producto o la sucursal no existen, o no tiene stock.reubicar en la sucursal',
      },
      409: { description: 'Ya está en esa zona (SAME_LOCATION)' },
      422: { description: 'El producto no tiene ubicación en la sucursal (LOCATION_REQUIRED)' },
    },
  })
  async relocate(
    @Body(new ZodPipe(relocationBody)) body: z.infer<typeof relocationBody>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof relocationResponse>> {
    const auth = authOf(request);
    await this.permissions.requireInBranch(auth, 'stock.reubicar', body.branchId);
    return this.db.transaction(async (tx) => {
      const moved = await this.stock.relocate(tx, {
        organizationId: auth.account.organizationId,
        branchId: body.branchId,
        productId: body.productId,
        location: body.location,
        reason: body.reason,
        userId: auth.account.id,
      });
      await this.audit.record(tx, {
        action: 'stock.relocated',
        entityType: 'product_branch',
        entityId: moved.productBranchId,
        before: {
          productId: body.productId,
          branchId: body.branchId,
          location: moved.from,
          quantity: moved.quantity,
        },
        after: {
          productId: body.productId,
          branchId: body.branchId,
          location: moved.to,
          quantity: moved.quantity,
        },
        reason: body.reason,
        branchId: body.branchId,
      });
      return {
        productId: body.productId,
        branchId: body.branchId,
        from: moved.from,
        to: moved.to,
        quantity: moved.quantity,
        movementIds: moved.movementIds,
      };
    });
  }

  @Post('ajustes')
  @RequirePermission('stock.ajustar')
  @HttpCode(201)
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary:
      'Ajuste de stock con motivo (stock.ajustar en la sucursal); queda en el kardex y en la auditoría',
    tags: ['inventario'],
    body: adjustmentBody,
    responses: {
      201: { description: 'Movimiento registrado', schema: adjustmentResponse },
      404: {
        description: 'El producto o la sucursal no existen, o no tiene el permiso en la sucursal',
      },
      409: {
        description:
          'Stock insuficiente (INSUFFICIENT_STOCK) o ubicación distinta (LOCATION_MISMATCH)',
      },
      403: { description: 'Indica un costo sin compra.registrar_costo' },
      422: {
        description:
          'Falta la ubicación (LOCATION_REQUIRED) o el costo (COST_REQUIRED), o indica un costo cuando el producto ya tiene promedio (COST_NOT_ALLOWED)',
      },
    },
  })
  async adjust(
    @Body(new ZodPipe(adjustmentBody)) body: z.infer<typeof adjustmentBody>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof adjustmentResponse>> {
    const auth = authOf(request);
    await this.permissions.requireInBranch(auth, 'stock.ajustar', body.branchId);
    // Fijar un costo es cargar un costo: exige el mismo permiso que en una compra.
    if (
      body.unitCost !== undefined &&
      !(await this.permissions.has(auth.account, 'compra.registrar_costo'))
    ) {
      throw new ForbiddenException();
    }
    const organizationId = auth.account.organizationId;
    return this.db.transaction(async (tx) => {
      const moved = await this.stock.recordMovement(tx, {
        organizationId,
        branchId: body.branchId,
        productId: body.productId,
        type: 'ADJUSTMENT',
        quantity: body.quantity,
        unitCost: body.unitCost ?? null,
        location: body.location ?? null,
        reason: body.reason,
        referenceType: 'stock_adjustment',
        userId: auth.account.id,
      });
      await this.audit.record(tx, {
        action: 'stock.adjusted',
        entityType: 'stock_movement',
        entityId: moved.movementId,
        after: {
          type: 'ADJUSTMENT',
          productId: body.productId,
          branchId: body.branchId,
          quantity: moved.quantity,
          location: moved.locationCode,
          stockAfter: moved.stockAfter,
        },
        reason: body.reason,
        branchId: body.branchId,
      });
      return {
        movementId: moved.movementId,
        productId: body.productId,
        branchId: body.branchId,
        quantity: moved.quantity,
        location: moved.locationCode,
        stockAfter: moved.stockAfter,
        unitCost: moved.unitCost,
        averageCost: moved.averageCost,
      };
    });
  }
}

@Controller('productos')
export class ProductKardexController {
  constructor(
    private readonly stock: StockService,
    private readonly permissions: PermissionService,
  ) {}

  @Get(':id/kardex')
  @RequirePermission('stock.ver')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @ApiDoc({
    summary: 'Kardex del producto en una sucursal (por defecto, la sucursal activa)',
    tags: ['inventario'],
    query: kardexQuery,
    responses: {
      200: {
        description: 'Saldo y movimientos, del más nuevo al más viejo',
        schema: kardexResponse,
      },
      404: { description: 'El producto no existe o no tiene el permiso en la sucursal' },
      422: { description: 'Sin sucursal activa ni branchId (BRANCH_REQUIRED)' },
    },
  })
  async kardex(
    @Param(new ZodPipe(kardexParams)) params: z.infer<typeof kardexParams>,
    @Query(new ZodPipe(kardexQuery)) query: z.infer<typeof kardexQuery>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof kardexResponse>> {
    const auth = authOf(request);
    const branchId = query.branchId ?? auth.branchId;
    if (!branchId) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRANCH_REQUIRED',
        'Indique la sucursal (branchId).',
      );
    }
    await this.permissions.requireInBranch(auth, 'stock.ver', branchId);
    const organizationId = auth.account.organizationId;
    if (!(await this.stock.productExists(organizationId, params.id))) throw new NotFoundException();
    return {
      productId: params.id,
      branchId,
      stock: await this.stock.availableStock(organizationId, params.id, branchId),
      movements: await this.stock.kardex(organizationId, params.id, branchId),
    };
  }
}
