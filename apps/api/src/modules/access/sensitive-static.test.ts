import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../../app.module.js';
import { listRoutes, Public, SensitiveFields } from '../../infra/http/index.js';
import { createLogger } from '../../infra/logging/index.js';
import { API_DOC, ApiDoc, OpenApiBuilder } from '../../infra/openapi/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { sensitiveKeysIn, undeclaredSensitiveFields } from '../../testing/sensitive-audit.js';

const costResponse = z.object({
  name: z.string(),
  unitCost: z.string(),
  lines: z.array(z.object({ margenMinimo: z.string() })),
});

@Public()
@Controller('solo-test-costos')
class UndeclaredCostController {
  @Get()
  @ApiDoc({ summary: 'x', responses: { 200: { description: 'x', schema: costResponse } } })
  route() {
    return {};
  }
}

@Public()
@Controller('solo-test-declarado')
class DeclaredCostController {
  @Get()
  @SensitiveFields('producto.ver_costo', ['unitCost'])
  @SensitiveFields('margen.ver', ['margenMinimo'])
  @ApiDoc({ summary: 'x', responses: { 200: { description: 'x', schema: costResponse } } })
  route() {
    return {};
  }
}

@Module({ controllers: [UndeclaredCostController, DeclaredCostController] })
class ProbeModule {}

async function build(imports: unknown[] = []) {
  const config = testAppConfig({ logLevel: 'error' });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config, createLogger(config)), ...(imports as [])],
  }).compile();
  try {
    return {
      document: moduleRef.get(OpenApiBuilder, { strict: false }).build(),
      routes: listRoutes(
        moduleRef.get(DiscoveryService, { strict: false }),
        moduleRef.get(MetadataScanner, { strict: false }),
      ),
      reflector: moduleRef.get(Reflector, { strict: false }),
    };
  } finally {
    await moduleRef.close();
  }
}

describe('barrido estático de costos y márgenes (B6-13)', () => {
  it('falla con un campo sensible en una ruta sin @SensitiveFields, a cualquier profundidad', async () => {
    const { document } = await build([ProbeModule]);
    expect(undeclaredSensitiveFields(document).sort()).toEqual([
      'GET /api/v1/solo-test-costos: margenMinimo',
      'GET /api/v1/solo-test-costos: unitCost',
    ]);
  });

  it('meta-test: ninguna ruta real expone un campo sensible sin declararlo', async () => {
    expect(undeclaredSensitiveFields((await build()).document)).toEqual([]);
  });

  // El barrido lee el OpenAPI: una ruta sin @ApiDoc no aparecería ahí y se le escaparía.
  it('meta-test: toda ruta real tiene @ApiDoc', async () => {
    const { routes, reflector } = await build();
    expect(routes.length).toBeGreaterThan(0);
    expect(
      routes.filter((r) => !reflector.get(API_DOC, r.handler as never)).map((r) => r.label),
    ).toEqual([]);
  });
});

describe('sensitiveKeysIn', () => {
  it('encuentra claves a cualquier profundidad y no marca valores', () => {
    expect(
      sensitiveKeysIn({ a: [{ costoReal: 1 }], b: { marginPct: 2 }, c: 'cost', ok: true }),
    ).toEqual(['$.a[0].costoReal', '$.b.marginPct']);
  });
});
