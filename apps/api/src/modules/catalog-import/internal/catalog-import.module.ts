import { Module } from '@nestjs/common';
import { CatalogModule } from '../../catalog/index.js';
import { InventoryModule } from '../../inventory/index.js';
import { ImportBatchService } from './import-batch.service.js';

// Importador de productos (docs/plan-importador.md). Sin controladores: los endpoints no se pidieron
// todavía. PermissionService llega del AccessModule (global).
@Module({
  imports: [CatalogModule, InventoryModule],
  providers: [ImportBatchService],
  exports: [ImportBatchService],
})
export class CatalogImportModule {}
