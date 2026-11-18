import { Module } from '@nestjs/common';
import { InventoryModule } from '../../inventory/index.js';
import { SALES_CLOCK, SALES_UNIT_OF_WORK, type SalesClock } from './ports.js';
import { postgresCatalog, SALES_CATALOG_FACTORY } from './postgres/inventory-catalog.js';
import { PostgresSalesUnitOfWork } from './postgres/postgres-ports.js';
import { QuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';

const systemClock: SalesClock = { now: () => new Date() };

// Ventas, devoluciones y cotizaciones (HITO 6). PermissionService llega del AccessModule (global);
// el kardex, de InventoryModule.
@Module({
  imports: [InventoryModule],
  controllers: [SalesController, QuotesController],
  providers: [
    SalesService,
    QuotesService,
    { provide: SALES_UNIT_OF_WORK, useClass: PostgresSalesUnitOfWork },
    { provide: SALES_CLOCK, useValue: systemClock },
    { provide: SALES_CATALOG_FACTORY, useValue: postgresCatalog },
  ],
})
export class SalesModule {}
