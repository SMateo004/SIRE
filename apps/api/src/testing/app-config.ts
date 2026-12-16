import type { AppConfig } from '../infra/config/index.js';

// Configuración de prueba (fuera del build: tsconfig.build.json excluye src/testing). Sin llave de
// firma: TokenService genera una efímera, como en desarrollo.
export function testAppConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    isProduction: false,
    host: '127.0.0.1',
    port: 0,
    logLevel: 'silent',
    logDir: null,
    backupDir: null,
    databaseUrl: 'postgres://app_rw:x@127.0.0.1:1/sisrep',
    trustProxy: false,
    webRoot: null,
    auth: {
      signingKey: null,
      allowEphemeralKey: true,
      previousKey: null,
      allowedOrigins: ['http://localhost:8080'],
    },
    mfa: { encryption: null, recoveryHmac: null },
    ...overrides,
  };
}
