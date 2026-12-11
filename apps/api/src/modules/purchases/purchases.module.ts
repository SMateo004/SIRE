import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/index.js';
import { InventoryModule } from '../inventory/index.js';
import { PurchaseController } from './internal/purchase.controller.js';
import { PurchaseService } from './internal/purchase.service.js';

@Module({
  imports: [InventoryModule, CatalogModule],
  controllers: [PurchaseController],
  providers: [PurchaseService],
})
export class PurchasesModule {}
