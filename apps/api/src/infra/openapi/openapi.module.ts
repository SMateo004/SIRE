import { Controller, type DynamicModule, Get, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { OpenApiBuilder } from './openapi.builder.js';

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
