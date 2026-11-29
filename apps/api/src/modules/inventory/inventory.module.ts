import { Module } from '@nestjs/common';
import { ProductKardexController, StockController } from './internal/stock.controller.js';
import { StockService } from './internal/stock.service.js';

@Module({
  controllers: [StockController, ProductKardexController],
  providers: [StockService],
  exports: [StockService],
})
export class InventoryModule {}
