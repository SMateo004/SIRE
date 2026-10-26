import { type DynamicModule, Module } from '@nestjs/common';
import type { Logger } from 'pino';
import { type AppConfig, ConfigModule } from './infra/config/index.js';
import { DatabaseModule } from './infra/database/index.js';
import { LoggingModule } from './infra/logging/index.js';
import { OpenApiModule } from './infra/openapi/index.js';
import { HealthModule } from './modules/health/index.js';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule.forRoot(logger),
        DatabaseModule,
        OpenApiModule.forRoot({ expose: !config.isProduction }),
        HealthModule,
      ],
    };
  }
}
