import { Module } from '@nestjs/common';
import {
  BrandsController,
  CategoriesController,
  MarginSettingsController,
} from './catalog-settings.controller.js';
import { CatalogSettingsService } from './catalog-settings.service.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';

// Catálogo (ADR-027): alta y edición de productos, categorías y marcas, y el margen mínimo por
// producto, categoría y global con el interruptor de la alerta (ADR-017).
@Module({
  controllers: [
    ProductsController,
    CategoriesController,
    BrandsController,
    MarginSettingsController,
  ],
  providers: [ProductsService, CatalogSettingsService],
  exports: [ProductsService],
})
export class CatalogModule {}
