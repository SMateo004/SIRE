import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

const VALID = { DATABASE_URL: 'postgres://app_rw:pw@localhost:5432/sisrep' };

describe('loadConfig', () => {
  it('aplica valores por defecto con la configuración mínima', () => {
    expect(loadConfig(VALID)).toEqual({
      nodeEnv: 'development',
      isProduction: false,
      host: '0.0.0.0',
      port: 3000,
      logLevel: 'info',
      databaseUrl: VALID.DATABASE_URL,
    });
  });

  it('falla si falta DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(/DATABASE_URL: es obligatoria/);
  });

  it('reporta todas las variables inválidas juntas', () => {
    try {
      loadConfig({ ...VALID, PORT: '99999', NODE_ENV: 'prod' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join('\n');
      expect(issues).toMatch(/^PORT:/m);
      expect(issues).toMatch(/^NODE_ENV:/m);
    }
  });

  it('nunca incluye el valor de una variable en el mensaje', () => {
    // Valor de prueba, no es una credencial.
    const marker = 'valor-que-no-debe-aparecer';
    let message = '';
    try {
      loadConfig({ DATABASE_URL: `mysql://app:${marker}@db/x` });
    } catch (error) {
      message = (error as ConfigError).message;
    }
    expect(message).toMatch(/^Configuración inválida/);
    expect(message).not.toContain(marker);
  });
});
