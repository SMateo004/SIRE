import { Body, Controller, Get, Header, Param, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { RequirePermission, SensitiveFields, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import { actorOf, mapRuleErrors, quoteView, saleView } from './http.js';
import { QuotesService } from './quotes.service.js';
import {
  convertQuoteBody,
  COST_FIELDS,
  createQuoteBody,
  idParams,
  listQuotesQuery,
  MARGIN_FIELDS,
  quoteListResponse,
  quoteResponse,
  saleResponse,
} from './schemas.js';

// La versión imprimible no ejecuta scripts ni carga nada externo: solo su propio CSS.
const PRINT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Cotizaciones (decisión 5). Sin una clave propia en el catálogo de permisos, usan venta.crear
// [SUPUESTO]: quien vende, cotiza.
@Controller('cotizaciones')
export class QuotesController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @RequirePermission('venta.crear')
  @ApiDoc({
    summary: 'Crea una cotización con los precios aprobados; no reserva stock',
    tags: ['cotizaciones'],
    body: createQuoteBody,
    responses: {
      201: { description: 'Cotización abierta', schema: quoteResponse },
      422: { description: 'Datos inválidos' },
    },
  })
  create(
    @Req() request: FastifyRequest,
    @Body(new ZodPipe(createQuoteBody)) input: z.output<typeof createQuoteBody>,
  ) {
    return mapRuleErrors(async () =>
      quoteView(await this.quotes.create(actorOf(request, this.permissions), input)),
    );
  }

  @Get()
  @RequirePermission('venta.crear')
  @ApiDoc({
    summary: 'Lista las cotizaciones de la sucursal activa, de la más nueva a la más vieja',
    tags: ['cotizaciones'],
    query: listQuotesQuery,
    responses: { 200: { description: 'Página de cotizaciones', schema: quoteListResponse } },
  })
  list(
    @Req() request: FastifyRequest,
    @Query(new ZodPipe(listQuotesQuery)) page: z.output<typeof listQuotesQuery>,
  ) {
    return mapRuleErrors(async () => ({
      items: (
        await this.quotes.list(actorOf(request, this.permissions), {
          limit: page.limit,
          ...(page.before === undefined ? {} : { beforeNumber: page.before }),
        })
      ).map(quoteView),
    }));
  }

  @Get(':id')
  @RequirePermission('venta.crear')
  @ApiDoc({
    summary: 'Muestra una cotización',
    tags: ['cotizaciones'],
    responses: {
      200: { description: 'Cotización', schema: quoteResponse },
      404: { description: 'No existe' },
    },
  })
  get(@Req() request: FastifyRequest, @Param(new ZodPipe(idParams)) params: { id: string }) {
    return mapRuleErrors(async () =>
      quoteView(await this.quotes.get(actorOf(request, this.permissions), params.id)),
    );
  }

  @Post(':id/convertir')
  @RequirePermission('venta.crear')
  @SensitiveFields('producto.ver_costo', COST_FIELDS)
  @SensitiveFields('margen.ver', MARGIN_FIELDS)
  @ApiDoc({
    summary: 'Convierte una cotización vigente en venta, en la sucursal activa',
    tags: ['cotizaciones'],
    body: convertQuoteBody,
    responses: {
      201: { description: 'Venta completada', schema: saleResponse },
      409: { description: 'Cotización vencida o ya convertida, o stock insuficiente' },
    },
  })
  convert(
    @Req() request: FastifyRequest,
    @Param(new ZodPipe(idParams)) params: { id: string },
    @Body(new ZodPipe(convertQuoteBody)) input: z.output<typeof convertQuoteBody>,
  ) {
    return mapRuleErrors(async () =>
      saleView(await this.quotes.convert(actorOf(request, this.permissions), params.id, input)),
    );
  }

  @Get(':id/imprimir')
  @RequirePermission('venta.crear')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Content-Security-Policy', PRINT_CSP)
  @Header('Cache-Control', 'no-store')
  @ApiDoc({
    summary: 'Versión imprimible (HTML) de una cotización, en BOB, sin costos',
    tags: ['cotizaciones'],
    responses: {
      200: { description: 'HTML con CSS de impresión' },
      404: { description: 'No existe' },
    },
  })
  print(@Req() request: FastifyRequest, @Param(new ZodPipe(idParams)) params: { id: string }) {
    return mapRuleErrors(() => this.quotes.print(actorOf(request, this.permissions), params.id));
  }
}
