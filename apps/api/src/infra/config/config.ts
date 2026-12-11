import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { isIP } from 'node:net';
import { roleDatabaseUrl } from '@sisrep/db';
import { z } from 'zod';

const NODE_ENV_VALUES = ['development', 'test', 'production'] as const;
const NODE_ENV = z.enum(NODE_ENV_VALUES).default('development');
// La aplicación se conecta como app_rw; nunca con el rol de migraciones.
const DATABASE_URL = z.url({ protocol: /^postgres(ql)?$/, error: 'debe ser una URL postgres://' });
const KEY_ID = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/, 'de 1 a 64 letras, números, . _ o -');

// Orígenes de la web que pueden llamar a /auth (ADR-005 §2). Sin la variable, en desarrollo se
// aceptan la web de Compose y la de Vite.
const DEV_ALLOWED_ORIGINS = ['http://localhost:8080', 'http://localhost:5173'];

const envSchema = z
  .object({
    // Sin default aquí: la llave efímera exige NODE_ENV escrito explícitamente (ver abajo).
    NODE_ENV: z.enum(NODE_ENV_VALUES).optional(),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    // Carpeta de logs con rotación diaria (además de la consola). Sin definir, solo consola.
    LOG_DIR: z.string().min(1).optional(),
    // Carpeta de los respaldos (la de las tareas programadas): la API solo la lee, para el «Estado del sistema».
    BACKUP_DIR: z.string().min(1).optional(),
    DATABASE_URL,
    // Llave privada ES256 (PEM en base64) con la que se firman los access tokens, y su kid.
    JWT_PRIVATE_KEY: z.string().min(1).optional(),
    JWT_KEY_ID: KEY_ID.optional(),
    // Llave pública anterior: solo verifica tokens ya emitidos, para rotar sin cortar sesiones.
    JWT_PREVIOUS_PUBLIC_KEY: z.string().min(1).optional(),
    JWT_PREVIOUS_KEY_ID: KEY_ID.optional(),
    AUTH_ALLOWED_ORIGINS: z.string().min(1).optional(),
    // Carpeta de la web compilada (apps/web/dist). Con ella, la API sirve también la web: un solo
    // origen sin proxy, como en Render (PD-19). Sin ella, la sirve Caddy (docker-compose) o Vite.
    WEB_ROOT: z.string().min(1).optional(),
    // Proxy de confianza (Caddy): "false" o las IP exactas del proxy, separadas por coma. Nunca
    // "true" ni rangos: solo el X-Forwarded-For que agrega nuestro proxy cuenta, y una petición que
    // llega directo a la API con un X-Forwarded-For inventado conserva su IP real (ADR-005 §4).
    // "hops:N" (1 a 3) confía en los N proxies más cercanos sin conocer su IP. Solo donde la API no
    // recibe tráfico que esquive ese proxy, como un servicio web de Render detrás de su balanceador (PD-17).
    TRUST_PROXY: z.string().min(1).default('false'),
    // 2FA (ADR-020 §3, ADR-025): 32 bytes en base64, cada una con su id y, al rotar, la anterior.
    MFA_ENCRYPTION_KEY: z.string().min(1).optional(),
    MFA_ENCRYPTION_KEY_ID: KEY_ID.optional(),
    MFA_PREVIOUS_ENCRYPTION_KEY: z.string().min(1).optional(),
    MFA_PREVIOUS_ENCRYPTION_KEY_ID: KEY_ID.optional(),
    MFA_RECOVERY_HMAC_KEY: z.string().min(1).optional(),
    MFA_RECOVERY_HMAC_KEY_ID: KEY_ID.optional(),
    MFA_PREVIOUS_RECOVERY_HMAC_KEY: z.string().min(1).optional(),
    MFA_PREVIOUS_RECOVERY_HMAC_KEY_ID: KEY_ID.optional(),
  })
  .superRefine((e, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (Boolean(e.JWT_PRIVATE_KEY) !== Boolean(e.JWT_KEY_ID)) {
      issue('JWT_KEY_ID', 'JWT_PRIVATE_KEY y JWT_KEY_ID van juntas');
    }
    if (Boolean(e.JWT_PREVIOUS_PUBLIC_KEY) !== Boolean(e.JWT_PREVIOUS_KEY_ID)) {
      issue('JWT_PREVIOUS_KEY_ID', 'JWT_PREVIOUS_PUBLIC_KEY y JWT_PREVIOUS_KEY_ID van juntas');
    }
    if (e.JWT_KEY_ID && e.JWT_KEY_ID === e.JWT_PREVIOUS_KEY_ID) {
      issue('JWT_PREVIOUS_KEY_ID', 'debe ser distinto de JWT_KEY_ID');
    }
    // La llave efímera es solo para desarrollo y tests: sin llave, NODE_ENV tiene que ser
    // exactamente development o test. Sin NODE_ENV, o con production, la API no arranca.
    if (!e.JWT_PRIVATE_KEY && !allowsEphemeralKey(e.NODE_ENV)) {
      issue('JWT_PRIVATE_KEY', 'es obligatoria salvo con NODE_ENV=development o test');
    }
    if (e.NODE_ENV === 'production' && !e.AUTH_ALLOWED_ORIGINS) {
      issue('AUTH_ALLOWED_ORIGINS', 'es obligatoria en producción');
    }
    if (e.JWT_PRIVATE_KEY && !isEs256Key(decodePem(e.JWT_PRIVATE_KEY), 'private')) {
      issue('JWT_PRIVATE_KEY', 'debe ser una llave privada EC P-256 (ES256) en PEM, en base64');
    }
    if (e.JWT_PREVIOUS_PUBLIC_KEY && !isEs256Key(decodePem(e.JWT_PREVIOUS_PUBLIC_KEY), 'public')) {
      issue('JWT_PREVIOUS_PUBLIC_KEY', 'debe ser una llave pública EC P-256 en PEM, en base64');
    }
    if (e.AUTH_ALLOWED_ORIGINS && parseOrigins(e.AUTH_ALLOWED_ORIGINS) === null) {
      issue('AUTH_ALLOWED_ORIGINS', 'lista de orígenes http(s)://host[:puerto] separados por coma');
    }
    if (parseTrustProxy(e.TRUST_PROXY) === null) {
      issue(
        'TRUST_PROXY',
        'debe ser "false", las IP exactas del proxy separadas por coma, o hops:1 a hops:3',
      );
    }
    for (const [name, required] of [
      ['MFA_ENCRYPTION_KEY', true],
      ['MFA_PREVIOUS_ENCRYPTION_KEY', false],
      ['MFA_RECOVERY_HMAC_KEY', true],
      ['MFA_PREVIOUS_RECOVERY_HMAC_KEY', false],
    ] as const) {
      const value = e[name];
      const id = e[`${name}_ID`];
      if (Boolean(value) !== Boolean(id)) issue(`${name}_ID`, `${name} y ${name}_ID van juntas`);
      if (value && decodeKey(value) === null)
        issue(name, 'debe ser una llave de 32 bytes en base64');
      // Como la llave JWT: sin llave, solo con NODE_ENV exactamente development o test (efímera).
      if (required && !value && !allowsEphemeralKey(e.NODE_ENV)) {
        issue(name, 'es obligatoria salvo con NODE_ENV=development o test');
      }
    }
  });

export interface JwtSigningKey {
  kid: string;
  privateKeyPem: string;
}

export interface JwtVerificationKey {
  kid: string;
  publicKeyPem: string;
}

// Llaves del 2FA. null solo si allowEphemeralKey: la API genera una efímera al arrancar.
export interface MfaKeysConfig {
  encryption: KeyRingConfig | null;
  recoveryHmac: KeyRingConfig | null;
}

export interface KeyRingConfig {
  current: { id: string; key: Buffer };
  previous?: { id: string; key: Buffer } | undefined;
}

export interface AuthConfig {
  // null solo si allowEphemeralKey: la API genera una llave efímera al arrancar.
  signingKey: JwtSigningKey | null;
  // true solo con NODE_ENV exactamente development o test.
  allowEphemeralKey: boolean;
  previousKey: JwtVerificationKey | null;
  allowedOrigins: string[];
}

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  host: string;
  port: number;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
  logDir: string | null;
  backupDir: string | null;
  databaseUrl: string;
  // false, las IP exactas del proxy o cuántos proxies de confianza (hops:N).
  trustProxy: false | string[] | number;
  // Carpeta de la web que sirve la API, o null.
  webRoot: string | null;
  auth: AuthConfig;
  mfa: MfaKeysConfig;
}

// Lo que necesitan los comandos de servidor (create-admin, seed, unlock-user): sin llaves JWT.
export interface CliConfig {
  nodeEnv: AppConfig['nodeEnv'];
  databaseUrl: string;
}

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Configuración inválida:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

// Falla al arrancar si falta o es inválida alguna variable. Los mensajes nunca incluyen los valores.
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const e = parse(envSchema, env);
  const nodeEnv = e.NODE_ENV ?? 'development';
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    logDir: e.LOG_DIR ?? null,
    backupDir: e.BACKUP_DIR ?? null,
    databaseUrl: e.DATABASE_URL,
    trustProxy: parseTrustProxy(e.TRUST_PROXY)!,
    webRoot: e.WEB_ROOT ?? null,
    auth: {
      signingKey:
        e.JWT_PRIVATE_KEY && e.JWT_KEY_ID
          ? { kid: e.JWT_KEY_ID, privateKeyPem: decodePem(e.JWT_PRIVATE_KEY) }
          : null,
      allowEphemeralKey: allowsEphemeralKey(e.NODE_ENV),
      previousKey:
        e.JWT_PREVIOUS_PUBLIC_KEY && e.JWT_PREVIOUS_KEY_ID
          ? { kid: e.JWT_PREVIOUS_KEY_ID, publicKeyPem: decodePem(e.JWT_PREVIOUS_PUBLIC_KEY) }
          : null,
      allowedOrigins: e.AUTH_ALLOWED_ORIGINS
        ? parseOrigins(e.AUTH_ALLOWED_ORIGINS)!
        : DEV_ALLOWED_ORIGINS,
    },
    mfa: {
      encryption: ring(
        e.MFA_ENCRYPTION_KEY,
        e.MFA_ENCRYPTION_KEY_ID,
        e.MFA_PREVIOUS_ENCRYPTION_KEY,
        e.MFA_PREVIOUS_ENCRYPTION_KEY_ID,
      ),
      recoveryHmac: ring(
        e.MFA_RECOVERY_HMAC_KEY,
        e.MFA_RECOVERY_HMAC_KEY_ID,
        e.MFA_PREVIOUS_RECOVERY_HMAC_KEY,
        e.MFA_PREVIOUS_RECOVERY_HMAC_KEY_ID,
      ),
    },
  };
}

const cliSchema = z.object({ NODE_ENV, DATABASE_URL });

export function loadCliConfig(env: NodeJS.ProcessEnv): CliConfig {
  const e = parse(cliSchema, env);
  return { nodeEnv: e.NODE_ENV, databaseUrl: e.DATABASE_URL };
}

// Una variable vacía (`JWT_PRIVATE_KEY=` en .env o en Compose) cuenta como no definida.
/**
 * Sin DATABASE_URL, con DATABASE_ADMIN_URL y APP_RW_PASSWORD (Render, PD-18), arma la URL de app_rw:
 * el mismo servidor y la misma base, con ese usuario. Una URL escrita siempre manda.
 */
function withDerivedDatabaseUrl(env: Record<string, string | undefined>) {
  const { DATABASE_URL: url, DATABASE_ADMIN_URL: admin, APP_RW_PASSWORD: password } = env;
  if (url || !admin || !password) return env;
  try {
    return { ...env, DATABASE_URL: roleDatabaseUrl(admin, 'app_rw', password) };
  } catch {
    // Una URL de administrador ilegible: queda la falta de DATABASE_URL, sin mostrar el valor.
    return env;
  }
}

function parse<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.infer<T> {
  const defined = withDerivedDatabaseUrl(
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')),
  );
  const result = schema.safeParse(defined);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => {
        const name = issue.path.join('.');
        return issue.code === 'invalid_type' && issue.input === undefined
          ? `${name}: es obligatoria`
          : `${name}: ${issue.message}`;
      }),
    );
  }
  return result.data;
}

function allowsEphemeralKey(nodeEnv: string | undefined): boolean {
  return nodeEnv === 'development' || nodeEnv === 'test';
}

function decodePem(base64: string): string {
  return Buffer.from(base64, 'base64').toString('utf8');
}

function isEs256Key(pem: string, kind: 'private' | 'public'): boolean {
  let key: KeyObject;
  try {
    key = kind === 'private' ? createPrivateKey(pem) : createPublicKey(pem);
  } catch {
    return false;
  }
  return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
}

function parseOrigins(value: string): string[] | null {
  const origins: string[] = [];
  for (const raw of value.split(',').map((s) => s.trim())) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    // Un origen es esquema + host + puerto: sin ruta, consulta ni barra final.
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== raw) return null;
    origins.push(url.origin);
  }
  return origins;
}

function parseTrustProxy(value: string): false | string[] | number | null {
  if (value === 'false') return false;
  const hops = /^hops:([1-3])$/.exec(value.trim());
  if (hops) return Number(hops[1]);
  const entries = value.split(',').map((s) => s.trim());
  return entries.length > 0 && entries.every((entry) => isIP(entry) !== 0) ? entries : null;
}

function decodeKey(base64: string): Buffer | null {
  const key = Buffer.from(base64, 'base64');
  return key.length === 32 ? key : null;
}

function ring(
  key: string | undefined,
  id: string | undefined,
  previousKey: string | undefined,
  previousId: string | undefined,
): KeyRingConfig | null {
  if (!key || !id) return null;
  return {
    current: { id, key: decodeKey(key)! },
    ...(previousKey &&
      previousId && { previous: { id: previousId, key: decodeKey(previousKey)! } }),
  };
}
