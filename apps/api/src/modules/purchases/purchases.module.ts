import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/index.js';
import { PurchaseController } from './internal/purchase.controller.js';
import { PurchaseService } from './internal/purchase.service.js';

@Module({
  imports: [InventoryModule],
  controllers: [PurchaseController],
  providers: [PurchaseService],
})
export class PurchasesModule {}
