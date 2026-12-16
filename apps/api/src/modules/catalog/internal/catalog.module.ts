import { Module } from '@nestjs/common';
import { InventoryModule } from '../../inventory/index.js';
import { PricingModule } from '../../pricing/index.js';
import { SalesModule } from '../../sales/index.js';
import {
  BrandsController,
  CategoriesController,
  MarginSettingsController,
} from './catalog-settings.controller.js';
import { AttributesController } from './attributes.controller.js';
import { AttributesService } from './attributes.service.js';
import { CatalogSettingsService } from './catalog-settings.service.js';
import { GuidedSetupService } from './guided-setup.service.js';
import { PriceChangeController } from './price-change.controller.js';
import { PriceChangeService } from './price-change.service.js';
import { ProductSetupService } from './product-setup.service.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

// Catálogo (ADR-027): alta y edición de productos, categorías y marcas, y el margen mínimo por
// producto, categoría y global con el interruptor de la alerta (ADR-017), y el buscador (CLAUDE.md §7).
@Module({
  imports: [InventoryModule, PricingModule, SalesModule],
  controllers: [
    ProductsController,
    PriceChangeController,
    CategoriesController,
    AttributesController,
    BrandsController,
    MarginSettingsController,
    SearchController,
  ],
  providers: [
    ProductsService,
    ProductSetupService,
    GuidedSetupService,
    PriceChangeService,
    CatalogSettingsService,
    AttributesService,
    SearchService,
  ],
  exports: [ProductsService, CatalogSettingsService, PriceChangeService],
})
export class CatalogModule {}
