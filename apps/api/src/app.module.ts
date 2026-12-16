import { type DynamicModule, Module } from '@nestjs/common';
import type { Logger } from 'pino';
import { AuditModule } from './infra/audit/index.js';
import { type AppConfig, ConfigModule } from './infra/config/index.js';
import { DatabaseModule } from './infra/database/index.js';
import { LoggingModule } from './infra/logging/index.js';
import { OpenApiModule } from './infra/openapi/index.js';
import { AccessModule } from './modules/access/index.js';
import { AuditViewModule } from './modules/audit-view/index.js';
import { SystemStatusModule } from './modules/system-status/index.js';
import { AuthModule } from './modules/auth/index.js';
import { CatalogModule } from './modules/catalog/index.js';
import { HealthModule } from './modules/health/index.js';
import { PlatformModule } from './modules/platform/index.js';
import { InventoryModule } from './modules/inventory/index.js';
import { PurchasesModule } from './modules/purchases/index.js';
import { PricingModule } from './modules/pricing/index.js';
import { SalesModule } from './modules/sales/index.js';
import { CatalogImportModule } from './modules/catalog-import/index.js';
import { SettingsModule } from './modules/settings/index.js';
import { TransfersModule } from './modules/transfers/index.js';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule.forRoot(logger),
        DatabaseModule,
        AuditModule,
        OpenApiModule.forRoot({ expose: !config.isProduction }),
        AccessModule,
        AuthModule,
        AuditViewModule,
        SystemStatusModule,
        PlatformModule,
        CatalogModule,
        HealthModule,
        InventoryModule,
        PurchasesModule,
        TransfersModule,
        PricingModule,
        SalesModule,
        SettingsModule,
        CatalogImportModule,
      ],
    };
  }
}
