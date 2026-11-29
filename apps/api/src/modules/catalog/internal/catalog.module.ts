import { Module } from '@nestjs/common';
import { InventoryModule } from '../../inventory/index.js';
import { PricingModule } from '../../pricing/index.js';
import {
  BrandsController,
  CategoriesController,
  MarginSettingsController,
} from './catalog-settings.controller.js';
import { CatalogSettingsService } from './catalog-settings.service.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

// Catálogo (ADR-027): alta y edición de productos, categorías y marcas, y el margen mínimo por
// producto, categoría y global con el interruptor de la alerta (ADR-017), y el buscador (CLAUDE.md §7).
@Module({
  imports: [InventoryModule, PricingModule],
  controllers: [
    ProductsController,
    CategoriesController,
    BrandsController,
    MarginSettingsController,
    SearchController,
  ],
  providers: [ProductsService, CatalogSettingsService, SearchService],
  exports: [ProductsService, CatalogSettingsService],
})
export class CatalogModule {}
