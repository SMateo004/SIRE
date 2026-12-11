import { Module } from '@nestjs/common';
import { InventoryModule } from '../../inventory/index.js';
import { PricingModule, PricingService } from '../../pricing/index.js';
import { SALES_CLOCK, SALES_UNIT_OF_WORK, type SalesClock } from './ports.js';
import { pricedCatalog, SALES_CATALOG_FACTORY } from './postgres/inventory-catalog.js';
import { PostgresSalesUnitOfWork } from './postgres/postgres-ports.js';
import { QuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';
import { CashController } from './cash.controller.js';
import { CashCloseService } from './cash-close.service.js';
import { DailyReportService } from './daily-report.service.js';
import { MarginPreviewService } from './margin-preview.service.js';
import { ReportsController } from './reports.controller.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';

const systemClock: SalesClock = { now: () => new Date() };

// Ventas, devoluciones y cotizaciones (HITO 6). PermissionService llega del AccessModule (global);
// el kardex, de InventoryModule.
@Module({
  imports: [InventoryModule, PricingModule],
  controllers: [SalesController, QuotesController, ReportsController, CashController],
  providers: [
    SalesService,
    DailyReportService,
    CashCloseService,
    QuotesService,
    MarginPreviewService,
    { provide: SALES_UNIT_OF_WORK, useClass: PostgresSalesUnitOfWork },
    { provide: SALES_CLOCK, useValue: systemClock },
    { provide: SALES_CATALOG_FACTORY, useFactory: pricedCatalog, inject: [PricingService] },
  ],
  // La vista previa del margen la usa el alta de producto en un paso (catálogo).
  exports: [MarginPreviewService],
})
export class SalesModule {}
