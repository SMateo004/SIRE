import 'reflect-metadata';
import { Controller, Get, Module, type Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { Public, RequirePermission, readRouteAccess } from '../../infra/http/index.js';
import { createLogger, PinoNestLogger } from '../../infra/logging/index.js';
import { appRoutes } from '../../testing/app-routes.js';
import { testAppConfig } from '../../testing/app-config.js';

@Controller('sin-declarar')
class UndeclaredController {
  @Get('ruta')
  route() {
    return { ok: true };
  }
}
@Module({ controllers: [UndeclaredController] })
class UndeclaredModule {}

@Controller('doble')
class DoubleController {
  @Get()
  @Public()
  @RequirePermission('usuario.gestionar')
  route() {
    return { ok: true };
  }
}
@Module({ controllers: [DoubleController] })
class DoubleModule {}

async function boot(extra: Type): Promise<NestFastifyApplication> {
  const config = testAppConfig({ logLevel: 'error' });
  const logger = createLogger(config);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config, logger), extra],
  }).compile();
  return configureApp(
    moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger), {
      logger: new PinoNestLogger(logger),
    }),
    logger,
  );
}

describe('comprobación de rutas al iniciar (B6-04)', () => {
  it('una ruta sin declaración impide arrancar y el error dice cuál es', async () => {
    await expect(boot(UndeclaredModule)).rejects.toThrow(/GET sin-declarar\/ruta/);
  });

  it('una ruta con dos declaraciones también impide arrancar', async () => {
    await expect(boot(DoubleModule)).rejects.toThrow(/DoubleController\.route/);
  });

  // ADR-006 §4: el meta-test de CI. Recorre las rutas reales, así que una ruta nueva entra sola.
  it('meta-test: toda ruta de la API declara exactamente una opción', async () => {
    const routes = await appRoutes();
    expect(routes.length).toBeGreaterThan(0);
    const undeclared = routes
      .filter((route) => readRouteAccess(route.handler, route.controller) === null)
      .map((route) => route.label);
    expect(undeclared).toEqual([]);
  });
});
