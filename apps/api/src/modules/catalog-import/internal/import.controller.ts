import { Idempotent } from '../../../infra/idempotency/index.js';
import { LOCATION_MAX_LENGTH, REASON_MIN_LENGTH } from '@sisrep/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  PublicHttpError,
  RequirePermission,
  SensitiveFields,
  ZodPipe,
} from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { ImportBatchService, type ImportActor } from './import-batch.service.js';

// Importador por HTTP (IMP-18 a IMP-27). El archivo llega como cuerpo crudo (xlsx o CSV) con su
// propio límite de 20 MB (app.ts). importacion.ejecutar para todo menos revertir, que pide
// importacion.revertir (solo ADMIN, Q-6). El total valorizado viaja solo con producto.ver_costo.

/** Tipos de contenido que acepta POST /importaciones. */
export const IMPORT_FILE_CONTENT_TYPES = [
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
];

const uuid = z.uuid({ message: 'Identificador inválido' });
const idParams = z.strictObject({ id: uuid });
const reason = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, `El motivo es obligatorio: ${REASON_MIN_LENGTH} letras o más`)
  .max(500);

const uploadQuery = z.strictObject({
  archivo: z.string().trim().min(1, 'Falta el nombre del archivo').max(200),
  // Sin sucursal, la central (Q-1: el piloto abre con la central).
  branchId: uuid.optional(),
});
const issuesQuery = z.strictObject({
  severidad: z.enum(['ERROR', 'WARNING']).optional(),
  desde: z.coerce.number().int().min(0).default(0),
  limite: z.coerce.number().int().min(1).max(500).default(100),
});
const acceptLocationsBody = z.strictObject({
  locations: z.array(z.string().trim().min(1).max(LOCATION_MAX_LENGTH)).max(5000),
});
const applyBody = z.strictObject({
  acceptBrands: z.array(z.string().trim().min(1).max(200)).max(5000).default([]),
  acceptCategories: z.array(z.string().trim().min(1).max(200)).max(5000).default([]),
  // Vehículos nuevos de la hoja Compatibilidad, por nombre («Toyota Corolla 2008-2013», PD-14).
  acceptVehicles: z.array(z.string().trim().min(1).max(300)).max(5000).default([]),
});
export const revertBody = z.strictObject({ reason });

const named = z.array(z.object({ name: z.string(), rows: z.number() }));
const applied = z.object({
  createdProducts: z.number(),
  skippedRows: z.number(),
  units: z.number(),
  movements: z.number(),
});
const issue = z.object({
  sheet: z.string(),
  rowNumber: z.number(),
  field: z.string().nullable(),
  severity: z.enum(['ERROR', 'WARNING']),
  code: z.string(),
  message: z.string(),
});
const batchHeader = z.object({
  id: z.string(),
  branchId: z.string(),
  fileName: z.string(),
  format: z.string(),
  status: z.enum(['VALIDATED', 'WITH_ERRORS', 'APPLIED', 'REVERTED']),
  rowCount: z.number(),
  errorCount: z.number(),
  warningCount: z.number(),
  newBrands: named,
  newCategories: named,
  newLocations: named,
  newVehicles: named,
  acceptedLocations: z.array(z.string()),
  createdAt: z.string(),
  appliedAt: z.string().nullable(),
  appliedSummary: applied.nullable(),
  revertedAt: z.string().nullable(),
  revertReason: z.string().nullable(),
});
const reverted = z.object({ cancelledMovements: z.number(), discontinuedProducts: z.number() });
// Trabajo del lote en segundo plano: aplicar (MW-20) o revertir (MW-21).
const importJob = z.object({
  id: z.string(),
  batchId: z.string(),
  kind: z.enum(['APPLY', 'REVERT']),
  status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']),
  totalRows: z
    .number()
    .describe(
      'APPLY: filas que crean producto. REVERT: movimientos de stock inicial que se anulan',
    ),
  processedRows: z.number(),
  summary: z.union([applied, reverted]).nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
const batchDetail = batchHeader.extend({
  summary: z.object({
    status: z.string(),
    newProducts: z.number(),
    existingProducts: z.number(),
    units: z.number(),
    // Nombre cost*: el barrido de campos sensibles (B6-14) lo vigila.
    totalCost: z.string().optional().describe('Cantidad × costo; solo con producto.ver_costo'),
    newBrands: named,
    newCategories: named,
    newLocations: named,
    newVehicles: named,
    canApply: z.boolean(),
  }),
});

function actorOf(request: FastifyRequest): ImportActor {
  return { account: request.auth!.account };
}

@Controller('importaciones')
export class ImportController {
  constructor(private readonly imports: ImportBatchService) {}

  @Post()
  @RequirePermission('importacion.ejecutar')
  @SensitiveFields('producto.ver_costo', ['totalCost'])
  @ApiDoc({
    summary:
      'Sube el archivo (cuerpo crudo: xlsx o CSV, hasta 20 MB) y crea el borrador del lote, validado en seco',
    tags: ['importación'],
    query: uploadQuery,
    responses: {
      201: { description: 'Borrador del lote, con su resumen', schema: batchDetail },
      409: { description: 'El mismo archivo ya se subió (IMPORT_FILE_DUPLICATE)' },
      413: { description: 'Más de 20 MB' },
      415: { description: 'El cuerpo no es un archivo' },
      422: { description: 'Archivo ilegible, con macros, protegido o con otras columnas' },
    },
  })
  async upload(
    @Req() request: FastifyRequest,
    @Query(new ZodPipe(uploadQuery)) query: z.output<typeof uploadQuery>,
  ) {
    const body: unknown = request.body;
    if (!Buffer.isBuffer(body)) {
      throw new PublicHttpError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'IMPORT_FILE_REQUIRED',
        'Envía el archivo como cuerpo de la petición (xlsx o CSV).',
      );
    }
    const actor = actorOf(request);
    const batch = await this.imports.dryRun(actor, {
      bytes: new Uint8Array(body),
      fileName: query.archivo,
      branchId: query.branchId ?? (await this.imports.centralBranch(actor)),
    });
    return this.imports.detail(actor, batch.id);
  }

  @Get()
  @RequirePermission('importacion.ejecutar')
  @ApiDoc({
    summary: 'Historial de lotes, los más recientes primero',
    tags: ['importación'],
    responses: { 200: { description: 'Lotes', schema: z.array(batchHeader) } },
  })
  list(@Req() request: FastifyRequest) {
    return this.imports.list(actorOf(request));
  }

  @Get(':id')
  @RequirePermission('importacion.ejecutar')
  @SensitiveFields('producto.ver_costo', ['totalCost'])
  @ApiDoc({
    summary: 'El lote con su resumen para confirmar',
    tags: ['importación'],
    responses: {
      200: { description: 'Lote', schema: batchDetail },
      404: { description: 'No existe' },
    },
  })
  detail(@Req() request: FastifyRequest, @Param(new ZodPipe(idParams)) params: { id: string }) {
    return this.imports.detail(actorOf(request), params.id);
  }

  @Get(':id/incidencias')
  @RequirePermission('importacion.ejecutar')
  @ApiDoc({
    summary: 'Incidencias por fila del lote, paginadas y filtradas por severidad',
    tags: ['importación'],
    query: issuesQuery,
    responses: {
      200: {
        description: 'Página de incidencias',
        schema: z.object({ items: z.array(issue), total: z.number() }),
      },
    },
  })
  issues(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Query(new ZodPipe(issuesQuery)) query: z.output<typeof issuesQuery>,
  ) {
    return this.imports.issues(actorOf(request), params.id, {
      severity: query.severidad,
      offset: query.desde,
      limit: query.limite,
    });
  }

  @Post(':id/ubicaciones')
  @HttpCode(200)
  @RequirePermission('importacion.ejecutar')
  @SensitiveFields('producto.ver_costo', ['totalCost'])
  @ApiDoc({
    summary: 'Acepta las ubicaciones nuevas que creará el lote al aplicarse',
    tags: ['importación'],
    body: acceptLocationsBody,
    responses: {
      200: { description: 'Lote', schema: batchDetail },
      409: { description: 'El lote no está validado o ya se aplicó' },
    },
  })
  acceptLocations(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(acceptLocationsBody)) body: z.output<typeof acceptLocationsBody>,
  ) {
    return this.imports.acceptLocations(actorOf(request), params.id, body.locations);
  }

  @Post(':id/aplicar')
  @Idempotent()
  @HttpCode(202)
  @RequirePermission('importacion.ejecutar')
  @ApiDoc({
    summary:
      'Pide aplicar el lote en segundo plano (una transacción: productos, ubicación y stock inicial). El estado se consulta en GET /importaciones/:id/aplicacion',
    tags: ['importación'],
    body: applyBody,
    responses: {
      202: { description: 'El trabajo, en cola', schema: importJob },
      409: {
        description:
          'Con errores, ya aplicado, ya aplicándose, o marcas, categorías o ubicaciones sin aceptar',
      },
    },
  })
  apply(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(applyBody)) body: z.output<typeof applyBody>,
  ) {
    return this.imports.requestApply(actorOf(request), params.id, body);
  }

  @Get(':id/aplicacion')
  @RequirePermission('importacion.ejecutar')
  @ApiDoc({
    summary: 'Estado y progreso del último pedido de aplicación del lote',
    tags: ['importación'],
    responses: {
      200: { description: 'El trabajo', schema: importJob },
      404: { description: 'El lote no existe o nunca se pidió aplicarlo' },
    },
  })
  applyStatus(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
  ) {
    return this.imports.applyStatus(actorOf(request), params.id);
  }

  @Post(':id/revertir')
  @HttpCode(202)
  @RequirePermission('importacion.revertir')
  @ApiDoc({
    summary:
      'Pide revertir un lote aplicado en segundo plano: anula su stock inicial en el kardex y discontinúa sus productos. El estado se consulta en GET /importaciones/:id/reversion',
    tags: ['importación'],
    body: revertBody,
    responses: {
      202: { description: 'El trabajo, en cola', schema: importJob },
      409: {
        description:
          'No está aplicado, un producto tuvo movimientos después, o el lote ya tiene un trabajo en curso',
      },
    },
  })
  revert(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(revertBody)) body: z.output<typeof revertBody>,
  ) {
    return this.imports.requestRevert(actorOf(request), params.id, body.reason);
  }

  @Get(':id/reversion')
  @RequirePermission('importacion.revertir')
  @ApiDoc({
    summary: 'Estado y progreso del último pedido de reversión del lote',
    tags: ['importación'],
    responses: {
      200: { description: 'El trabajo', schema: importJob },
      404: { description: 'El lote no existe o nunca se pidió revertirlo' },
    },
  })
  revertStatus(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
  ) {
    return this.imports.revertStatus(actorOf(request), params.id);
  }
}
