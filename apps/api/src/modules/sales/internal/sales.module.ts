import { Module } from '@nestjs/common';
import { SALES_CLOCK, SALES_UNIT_OF_WORK, type SalesClock } from './ports.js';
import { PostgresSalesUnitOfWork } from './postgres/postgres-ports.js';
import { QuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';

const systemClock: SalesClock = { now: () => new Date() };

// Ventas, devoluciones y cotizaciones (HITO 6). PermissionService llega del AccessModule (global).
@Module({
  controllers: [SalesController, QuotesController],
  providers: [
    SalesService,
    QuotesService,
    { provide: SALES_UNIT_OF_WORK, useClass: PostgresSalesUnitOfWork },
    { provide: SALES_CLOCK, useValue: systemClock },
  ],
})
export class SalesModule {}
