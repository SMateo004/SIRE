import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { type DeclaredRoute, listRoutes } from '../infra/http/index.js';
import { createLogger } from '../infra/logging/index.js';
import { testAppConfig } from './app-config.js';

// Las rutas reales de la API, sin levantar HTTP ni base de datos. Es la lista que recorren los
// meta-tests: una ruta nueva entra sola.
export async function appRoutes(): Promise<DeclaredRoute[]> {
  const config = testAppConfig({ logLevel: 'error' });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config, createLogger(config))],
  }).compile();
  try {
    return listRoutes(
      moduleRef.get(DiscoveryService, { strict: false }),
      moduleRef.get(MetadataScanner, { strict: false }),
    );
  } finally {
    await moduleRef.close();
  }
}
