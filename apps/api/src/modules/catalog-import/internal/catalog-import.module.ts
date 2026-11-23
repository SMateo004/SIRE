import { Module } from '@nestjs/common';
import { CatalogModule } from '../../catalog/index.js';
import { InventoryModule } from '../../inventory/index.js';
import { ImportBatchService } from './import-batch.service.js';
import { ImportController } from './import.controller.js';

// Importador de productos (docs/plan-importador.md): borrador, aplicación y reversión por HTTP.
// PermissionService llega del AccessModule (global).
@Module({
  imports: [CatalogModule, InventoryModule],
  controllers: [ImportController],
  providers: [ImportBatchService],
  exports: [ImportBatchService],
})
export class CatalogImportModule {}
