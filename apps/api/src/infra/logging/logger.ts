import { pino, type Logger } from 'pino';
import type { AppConfig } from '../config/index.js';
import { RotatingFile } from './rotating-file.js';

// SEC-10: estos campos nunca llegan a los logs, estén en el primer nivel o anidados hasta dos niveles.
const SENSITIVE_KEYS = [
  'password',
  'temporaryPassword',
  'actorPassword',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'pin',
  'pinHash',
  'token',
  'accessToken',
  'refreshToken',
  'totpCode',
  'totpSecret',
  'recoveryCode',
  'secret',
];

// Costos y márgenes: el vendedor no los ve (CLAUDE.md §4), así que tampoco deben quedar en un archivo
// que puede leer cualquiera con acceso a la PC. Son los nombres que usan las respuestas y los cuerpos.
const COST_KEYS = [
  'unitCost',
  'realUnitCost',
  'averageCost',
  'weightedAverageCost',
  'purchaseCost',
  'productCost',
  'totalCost',
  'lineCost',
  'realCost',
  'extraCosts',
  'otherCosts',
  'costHistory',
  'margin',
  'marginPct',
];

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  ...[...SENSITIVE_KEYS, ...COST_KEYS].flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
];

// Un error de PostgreSQL trae en detail/where/parameters los valores de la fila que falló (un costo,
// un hash): el mensaje y la traza bastan para diagnosticar, lo demás no se escribe.
const DB_ERROR_FIELDS = ['detail', 'where', 'parameters', 'query', 'hint', 'internalQuery'];

export function serializeError(error: unknown): unknown {
  const plain = pino.stdSerializers.err(error as Error) as Record<string, unknown>;
  for (const field of DB_ERROR_FIELDS) delete plain[field];
  return plain;
}

export function createLogger(
  config: Pick<AppConfig, 'logLevel'> & { logDir?: string | null },
  destination?: pino.DestinationStream,
): Logger {
  // Con LOG_DIR, lo mismo va a la consola y a un archivo con rotación diaria.
  const target =
    destination ??
    (config.logDir
      ? pino.multistream([
          { stream: process.stdout },
          { stream: new RotatingFile({ dir: config.logDir }) },
        ])
      : undefined);
  return pino(
    {
      level: config.logLevel,
      base: { service: 'api' },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      serializers: { err: serializeError },
    },
    target,
  );
}
