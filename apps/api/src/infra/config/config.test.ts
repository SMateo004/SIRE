import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadCliConfig, loadConfig } from './config.js';

// La contraseña de la URL se genera en cada corrida.
const DATABASE_URL = `postgres://app_rw:${randomBytes(12).toString('hex')}@localhost:5432/sisrep`;
// Mínimo para arrancar sin llave: NODE_ENV explícito en development (o test).
const VALID = { DATABASE_URL, NODE_ENV: 'development' };

const pemBase64 = (pem: string | Buffer) => Buffer.from(pem).toString('base64');
const es256 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PRIVATE_KEY = pemBase64(es256.privateKey.export({ type: 'pkcs8', format: 'pem' }));
const PUBLIC_KEY = pemBase64(es256.publicKey.export({ type: 'spki', format: 'pem' }));
// Llaves del 2FA generadas en cada corrida: 32 bytes en base64.
const mfaKey = () => randomBytes(32).toString('base64');
const MFA_KEYS = {
  MFA_ENCRYPTION_KEY: mfaKey(),
  MFA_ENCRYPTION_KEY_ID: 'e1',
  MFA_RECOVERY_HMAC_KEY: mfaKey(),
  MFA_RECOVERY_HMAC_KEY_ID: 'h1',
};

const issuesOf = (env: NodeJS.ProcessEnv): string => {
  try {
    loadConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).issues.join('\n');
  }
  return '';
};

describe('loadConfig', () => {
  it('aplica valores por defecto con la configuración mínima', () => {
    expect(loadConfig(VALID)).toEqual({
      nodeEnv: 'development',
      isProduction: false,
      host: '0.0.0.0',
      port: 3000,
      logLevel: 'info',
      logDir: null,
      backupDir: null,
      databaseUrl: VALID.DATABASE_URL,
      trustProxy: false,
      webRoot: null,
      auth: {
        signingKey: null,
        allowEphemeralKey: true,
        previousKey: null,
        allowedOrigins: ['http://localhost:8080', 'http://localhost:5173'],
      },
      mfa: { encryption: null, recoveryHmac: null },
    });
  });

  it('falla si falta DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(/DATABASE_URL: es obligatoria/);
  });

  // PD-18: en Render, la URL de app_rw se arma con la del administrador de la base y la contraseña
  // de app_rw, sin copiarla a mano.
  it('sin DATABASE_URL, la arma con DATABASE_ADMIN_URL y APP_RW_PASSWORD como app_rw', () => {
    const admin = `postgresql://render_admin:${randomBytes(9).toString('hex')}@dpg-x-a:5432/sisrep?sslmode=require`;
    const password = `p/w@${randomBytes(6).toString('hex')}`;
    const config = loadConfig({
      NODE_ENV: 'development',
      DATABASE_ADMIN_URL: admin,
      APP_RW_PASSWORD: password,
    });
    const url = new URL(config.databaseUrl);
    expect(url.username).toBe('app_rw');
    expect(decodeURIComponent(url.password)).toBe(password);
    expect(url.host).toBe('dpg-x-a:5432');
    expect(url.pathname).toBe('/sisrep');
    expect(url.searchParams.get('sslmode')).toBe('require');
    // Con DATABASE_URL escrita, manda esa.
    expect(
      loadConfig({ ...VALID, DATABASE_ADMIN_URL: admin, APP_RW_PASSWORD: password }).databaseUrl,
    ).toBe(VALID.DATABASE_URL);
    // Una sola de las dos no alcanza.
    expect(issuesOf({ NODE_ENV: 'development', DATABASE_ADMIN_URL: admin })).toMatch(
      /^DATABASE_URL:/m,
    );
    expect(
      loadCliConfig({ DATABASE_ADMIN_URL: admin, APP_RW_PASSWORD: password }).databaseUrl,
    ).toBe(config.databaseUrl);
  });

  it('reporta todas las variables inválidas juntas', () => {
    const issues = issuesOf({ ...VALID, PORT: '99999', NODE_ENV: 'prod' });
    expect(issues).toMatch(/^PORT:/m);
    expect(issues).toMatch(/^NODE_ENV:/m);
  });

  it('nunca incluye el valor de una variable en el mensaje', () => {
    // Valor de prueba, no es una credencial.
    const marker = 'valor-que-no-debe-aparecer';
    let message = '';
    try {
      loadConfig({ DATABASE_URL: `mysql://app:${marker}@db/x`, JWT_PRIVATE_KEY: marker });
    } catch (error) {
      message = (error as ConfigError).message;
    }
    expect(message).toMatch(/^Configuración inválida/);
    expect(message).not.toContain(marker);
  });

  it('una variable vacía cuenta como no definida', () => {
    expect(
      loadConfig({ ...VALID, JWT_PRIVATE_KEY: '', JWT_KEY_ID: '' }).auth.signingKey,
    ).toBeNull();
  });

  describe('autenticación (ADR-005)', () => {
    it('en producción exige la llave de firma y los orígenes permitidos', () => {
      const issues = issuesOf({ ...VALID, NODE_ENV: 'production' });
      expect(issues).toMatch(
        /^JWT_PRIVATE_KEY: es obligatoria salvo con NODE_ENV=development o test/m,
      );
      expect(issues).toMatch(/^AUTH_ALLOWED_ORIGINS: es obligatoria en producción/m);
    });

    it('la llave efímera solo vale con NODE_ENV exactamente development o test', () => {
      expect(loadConfig({ DATABASE_URL, NODE_ENV: 'development' }).auth.allowEphemeralKey).toBe(
        true,
      );
      expect(loadConfig({ DATABASE_URL, NODE_ENV: 'test' }).auth.allowEphemeralKey).toBe(true);
      // Sin NODE_ENV, aunque el valor por defecto sea development, no hay llave efímera.
      expect(issuesOf({ DATABASE_URL })).toMatch(/^JWT_PRIVATE_KEY: es obligatoria/m);
      expect(issuesOf({ DATABASE_URL, NODE_ENV: '' })).toMatch(/^JWT_PRIVATE_KEY: es obligatoria/m);
      expect(issuesOf({ DATABASE_URL, NODE_ENV: 'production' })).toMatch(/^JWT_PRIVATE_KEY:/m);
      expect(issuesOf({ DATABASE_URL, NODE_ENV: 'Development' })).toMatch(/^NODE_ENV:/m);
      // Con llave, NODE_ENV puede faltar; la efímera queda deshabilitada.
      const withKey = loadConfig({
        DATABASE_URL,
        JWT_PRIVATE_KEY: PRIVATE_KEY,
        JWT_KEY_ID: 'k',
        ...MFA_KEYS,
      });
      expect(withKey.nodeEnv).toBe('development');
      expect(withKey.auth.allowEphemeralKey).toBe(false);
    });

    it('acepta una llave ES256 con su kid, la anterior para rotar y la lista de orígenes', () => {
      const config = loadConfig({
        ...VALID,
        NODE_ENV: 'production',
        ...MFA_KEYS,
        JWT_PRIVATE_KEY: PRIVATE_KEY,
        JWT_KEY_ID: 'k2',
        JWT_PREVIOUS_PUBLIC_KEY: PUBLIC_KEY,
        JWT_PREVIOUS_KEY_ID: 'k1',
        AUTH_ALLOWED_ORIGINS: 'https://sis.example.bo, https://caja.example.bo:8443',
        TRUST_PROXY: '172.28.0.10, 127.0.0.1',
      });
      expect(config.auth.signingKey?.kid).toBe('k2');
      expect(config.auth.signingKey?.privateKeyPem).toMatch(/BEGIN PRIVATE KEY/);
      expect(config.auth.previousKey?.kid).toBe('k1');
      expect(config.auth.allowedOrigins).toEqual([
        'https://sis.example.bo',
        'https://caja.example.bo:8443',
      ]);
      expect(config.trustProxy).toEqual(['172.28.0.10', '127.0.0.1']);
      expect(config.auth.allowEphemeralKey).toBe(false);
    });

    it('rechaza una llave que no es EC P-256, y una llave sin kid', () => {
      const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const rsaPem = pemBase64(rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }));
      expect(issuesOf({ ...VALID, JWT_PRIVATE_KEY: rsaPem, JWT_KEY_ID: 'k' })).toMatch(
        /^JWT_PRIVATE_KEY: debe ser una llave privada EC P-256/m,
      );
      expect(issuesOf({ ...VALID, JWT_PRIVATE_KEY: PRIVATE_KEY })).toMatch(/^JWT_KEY_ID:/m);
    });

    it('rechaza orígenes con ruta o barra final, y un TRUST_PROXY inválido', () => {
      expect(issuesOf({ ...VALID, AUTH_ALLOWED_ORIGINS: 'https://sis.example.bo/' })).toMatch(
        /^AUTH_ALLOWED_ORIGINS:/m,
      );
      // Solo false, IP exactas o hops:N: ni "true", ni rangos, ni nombres, ni un número suelto.
      for (const value of [
        'true',
        '10.0.0.0/8',
        '172.28.0.10/32',
        'caddy',
        '1',
        'hops:0',
        'hops:4',
        'hops:1,127.0.0.1',
      ]) {
        expect(issuesOf({ ...VALID, TRUST_PROXY: value })).toMatch(/^TRUST_PROXY:/m);
      }
    });

    // PD-17: en Render, el balanceador delante de la API no tiene IP publicada.
    it('TRUST_PROXY=hops:N confía en los N proxies más cercanos', () => {
      expect(loadConfig({ ...VALID, TRUST_PROXY: 'hops:2' }).trustProxy).toBe(2);
      expect(loadConfig({ ...VALID, TRUST_PROXY: 'hops:1' }).trustProxy).toBe(1);
    });
  });
});

describe('loadCliConfig', () => {
  // Los comandos de servidor (create-admin, unlock-user) no necesitan llaves JWT, ni en producción.
  it('solo pide la base de datos', () => {
    expect(loadCliConfig({ ...VALID, NODE_ENV: 'production' })).toEqual({
      nodeEnv: 'production',
      databaseUrl: VALID.DATABASE_URL,
    });
  });

  describe('llaves del 2FA (ADR-020 §3, ADR-025 §1)', () => {
    it('en producción exige la llave de cifrado y la de HMAC de los códigos', () => {
      const issues = issuesOf({ ...VALID, NODE_ENV: 'production' });
      expect(issues).toMatch(
        /^MFA_ENCRYPTION_KEY: es obligatoria salvo con NODE_ENV=development o test/m,
      );
      expect(issues).toMatch(
        /^MFA_RECOVERY_HMAC_KEY: es obligatoria salvo con NODE_ENV=development o test/m,
      );
    });

    it('decodifica las llaves con su id y la anterior para rotar', () => {
      const previous = mfaKey();
      const config = loadConfig({
        ...VALID,
        ...MFA_KEYS,
        MFA_PREVIOUS_ENCRYPTION_KEY: previous,
        MFA_PREVIOUS_ENCRYPTION_KEY_ID: 'e0',
      });
      expect(config.mfa.encryption?.current.id).toBe('e1');
      expect(config.mfa.encryption?.current.key).toEqual(
        Buffer.from(MFA_KEYS.MFA_ENCRYPTION_KEY, 'base64'),
      );
      expect(config.mfa.encryption?.previous?.id).toBe('e0');
      expect(config.mfa.encryption?.previous?.key).toEqual(Buffer.from(previous, 'base64'));
      expect(config.mfa.recoveryHmac?.current.id).toBe('h1');
      expect(config.mfa.recoveryHmac?.previous).toBeUndefined();
    });

    it('rechaza una llave que no mide 32 bytes y una llave sin id', () => {
      const short = randomBytes(16).toString('base64');
      expect(issuesOf({ ...VALID, ...MFA_KEYS, MFA_ENCRYPTION_KEY: short })).toMatch(
        /^MFA_ENCRYPTION_KEY: debe ser una llave de 32 bytes en base64/m,
      );
      expect(issuesOf({ ...VALID, ...MFA_KEYS, MFA_RECOVERY_HMAC_KEY_ID: '' })).toMatch(
        /^MFA_RECOVERY_HMAC_KEY_ID:/m,
      );
      expect(issuesOf({ ...VALID, ...MFA_KEYS, MFA_PREVIOUS_ENCRYPTION_KEY: mfaKey() })).toMatch(
        /^MFA_PREVIOUS_ENCRYPTION_KEY_ID:/m,
      );
    });
  });
});
