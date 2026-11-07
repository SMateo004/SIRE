import { Inject, Injectable } from '@nestjs/common';
import { type Database, organizationSetting, type Transaction } from '@sisrep/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { DATABASE } from '../../../infra/database/index.js';

// Umbrales y tiempos de ADR-005 §3 y ADR-023 (reemplaza ADR-005 §4). Todos son [SUPUESTO] y se
// ajustan por organización con el ajuste `auth_policy` (solo las claves que cambian).
// Cada contador da una hora "no antes de" (último fallo + retraso); el intento que llega antes se
// rechaza sin verificar la contraseña. El servidor nunca duerme.
export const DEFAULT_AUTH_POLICY = {
  // Ventana en la que se cuentan los fallos (y solo los posteriores al último acierto).
  windowMinutes: 15,
  // Por par (cuenta + IP): desde el 3.er fallo, 1, 2, 4… s.
  pairDelayThreshold: 3,
  // Por IP, para todas las cuentas: umbral alto porque las PCs de una sucursal comparten IP.
  ipDelayThreshold: 50,
  // Tope del par y de la IP.
  maxDelaySeconds: 30,
  // Por cuenta, también para ADMIN: reemplaza al bloqueo duro. Cuenta solo los fallos desde IP
  // desconocidas y no se aplica a una IP conocida (ver knownIpDays). Desde el 5.º fallo, 1, 2,
  // 4… s, con tope de 60 s: a lo sumo un intento por minuto por cuenta desde IP desconocidas.
  accountDelayThreshold: 5,
  maxAccountDelaySeconds: 60,
  // IP conocida de una cuenta: una desde la que esa cuenta inició sesión con éxito en los últimos
  // N días. Desde ella solo rige el retraso del par cuenta + IP, así un atacante no puede dejar
  // esperando al dueño desde su PC de siempre.
  knownIpDays: 30,
  // Cada tantos fallos de una cuenta se registra auth.suspicious_attempts (cualquier cuenta).
  alertThreshold: 10,
  // 2FA (R-04): dos contadores por usuario, aparte del de contraseña, también para ADMIN. Solo un
  // 2FA correcto (TOTP o código de recuperación) o unlock-user reinician los dos; un login por
  // contraseña no toca ninguno.
  // TOTP (login, enrolamiento, paso reciente y regeneración de códigos): desde el 3.er fallo, 1, 2,
  // 4… s, con tope de 60 s.
  mfaDelayThreshold: 3,
  maxMfaDelaySeconds: 60,
  // Tope escalonado del TOTP (R-04): con 20 fallos acumulados sin 2FA correcto, 15 min entre
  // intentos; con 50, 1 h.
  mfaLongDelayFailures: 20,
  mfaLongDelaySeconds: 15 * 60,
  mfaLongestDelayFailures: 50,
  mfaLongestDelaySeconds: 60 * 60,
  // Códigos de recuperación: contador propio, que la espera del TOTP no bloquea. A lo sumo 5
  // fallos por hora: con 5 fallos en la última hora, el siguiente intento no antes de que el más
  // viejo de esos 5 cumpla la hora.
  recoveryCodeMaxFailures: 5,
  recoveryCodeWindowMinutes: 60,
  // Cada tantos fallos de un mismo contador del 2FA sin reinicio se registra
  // auth.mfa_suspicious_attempts.
  mfaAlertThreshold: 10,
  // Paso reciente (ADR-025 §2): minutos desde el último TOTP verificado en la sesión.
  stepUpMinutes: 5,
  // Vida de una contraseña temporal (reset, reset-password, create-admin; ADR-024 §3).
  temporaryPasswordHours: 72,
  idleMinutes: 30,
  absoluteHours: 12,
} as const;

export type AuthPolicy = { -readonly [K in keyof typeof DEFAULT_AUTH_POLICY]: number };

const positive = (max: number) => z.number().int().min(1).max(max);
export const authPolicyOverrides = z
  .strictObject({
    windowMinutes: positive(24 * 60),
    pairDelayThreshold: positive(100),
    ipDelayThreshold: positive(10_000),
    maxDelaySeconds: positive(60),
    accountDelayThreshold: positive(100),
    maxAccountDelaySeconds: positive(600),
    knownIpDays: positive(365),
    alertThreshold: positive(1_000),
    mfaDelayThreshold: positive(20),
    maxMfaDelaySeconds: positive(600),
    mfaLongDelayFailures: positive(1_000),
    mfaLongDelaySeconds: positive(24 * 3600),
    mfaLongestDelayFailures: positive(10_000),
    mfaLongestDelaySeconds: positive(24 * 3600),
    recoveryCodeMaxFailures: positive(100),
    recoveryCodeWindowMinutes: positive(24 * 60),
    mfaAlertThreshold: positive(1_000),
    stepUpMinutes: positive(60),
    temporaryPasswordHours: positive(720),
    idleMinutes: positive(24 * 60),
    absoluteHours: positive(7 * 24),
  })
  .partial();

export const AUTH_POLICY_SETTING = 'auth_policy';
const CACHE_MS = 60_000;

// Retraso (en segundos) que corresponde a una cantidad de fallos previos: 0 hasta el umbral y luego
// 1, 2, 4… con tope.
export function delaySecondsFor(failures: number, threshold: number, maxSeconds: number): number {
  if (failures < threshold) return 0;
  return Math.min(2 ** (failures - threshold), maxSeconds);
}

// Espera del TOTP (R-04) para una cantidad de fallos acumulados: exponencial hasta su tope, y luego
// los dos escalones largos.
export function mfaDelaySecondsFor(failures: number, policy: AuthPolicy): number {
  if (failures >= policy.mfaLongestDelayFailures) return policy.mfaLongestDelaySeconds;
  if (failures >= policy.mfaLongDelayFailures) return policy.mfaLongDelaySeconds;
  return delaySecondsFor(failures, policy.mfaDelayThreshold, policy.maxMfaDelaySeconds);
}

@Injectable()
export class AuthPolicyService {
  private readonly cache = new Map<string, { policy: AuthPolicy; until: number }>();

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  // Un ajuste inválido no rompe el login: se usan los valores por defecto.
  async get(organizationId: string | null): Promise<AuthPolicy> {
    if (!organizationId) return { ...DEFAULT_AUTH_POLICY };
    const cached = this.cache.get(organizationId);
    if (cached && cached.until > Date.now()) return cached.policy;
    const policy = await readAuthPolicy(this.db, organizationId);
    this.cache.set(organizationId, { policy, until: Date.now() + CACHE_MS });
    return policy;
  }
}

// Lectura sin caché, para los comandos de servidor (create-admin, reset-password), que no usan DI.
// Un ajuste inválido no rompe nada: se usan los valores por defecto.
export async function readAuthPolicy(
  db: Database | Transaction,
  organizationId: string,
): Promise<AuthPolicy> {
  const [row] = await db
    .select({ value: organizationSetting.value })
    .from(organizationSetting)
    .where(
      and(
        eq(organizationSetting.organizationId, organizationId),
        eq(organizationSetting.key, AUTH_POLICY_SETTING),
      ),
    );
  const overrides = authPolicyOverrides.safeParse(row?.value ?? {});
  const changed = Object.entries(overrides.success ? overrides.data : {}).filter(
    (entry): entry is [keyof AuthPolicy, number] => entry[1] !== undefined,
  );
  return { ...DEFAULT_AUTH_POLICY, ...Object.fromEntries(changed) };
}
