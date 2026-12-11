import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/index.js';
import { TransferController } from './internal/transfer.controller.js';
import { TransferService } from './internal/transfer.service.js';

@Module({
  imports: [InventoryModule],
  controllers: [TransferController],
  providers: [TransferService],
})
export class TransfersModule {}
