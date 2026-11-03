import { Controller, type DynamicModule, Get, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Public } from '../http/index.js';
import { OpenApiBuilder } from './openapi.builder.js';

// Solo fuera de producción (forRoot), y sin token: es la documentación para desarrollar.
@Public()
@Controller('api/docs')
class OpenApiController {
  constructor(private readonly builder: OpenApiBuilder) {}

  @Get()
  document(): Record<string, unknown> {
    return this.builder.build();
  }
}

@Module({})
export class OpenApiModule {
  // En producción el documento no se publica: no hay controlador.
  static forRoot(options: { expose: boolean }): DynamicModule {
    return {
      module: OpenApiModule,
      imports: [DiscoveryModule],
      providers: [OpenApiBuilder],
      controllers: options.expose ? [OpenApiController] : [],
      exports: [OpenApiBuilder],
    };
  }
}
