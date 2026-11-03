import { Inject, Injectable } from '@nestjs/common';
import { type Database, organizationSetting } from '@sisrep/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { DATABASE } from '../../../infra/database/index.js';

// Umbrales y tiempos de ADR-005 §3 y §4. Todos son [SUPUESTO] y se ajustan por organización con el
// ajuste `auth_policy` (solo las claves que cambian).
export const DEFAULT_AUTH_POLICY = {
  // Ventana en la que se cuentan los fallos (y solo los posteriores al último acierto).
  windowMinutes: 15,
  // Contador principal, por par (cuenta + IP): desde el 3.er fallo la respuesta espera 1, 2, 4… s.
  pairDelayThreshold: 3,
  // Por IP, para todas las cuentas: umbral alto porque las PCs de una sucursal comparten IP
  // pública. Solo aumenta el retraso; nunca bloquea.
  ipDelayThreshold: 50,
  maxDelaySeconds: 30,
  // Fallos de la cuenta (desde cualquier IP) que bloquean una cuenta que no es ADMIN. En ADMIN
  // registran auth.suspicious_attempts cada vez que se alcanza un múltiplo.
  lockThreshold: 10,
  lockMinutes: 15,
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
    lockThreshold: positive(1_000),
    lockMinutes: positive(24 * 60),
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

@Injectable()
export class AuthPolicyService {
  private readonly cache = new Map<string, { policy: AuthPolicy; until: number }>();

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  // Un ajuste inválido no rompe el login: se usan los valores por defecto.
  async get(organizationId: string | null): Promise<AuthPolicy> {
    if (!organizationId) return { ...DEFAULT_AUTH_POLICY };
    const cached = this.cache.get(organizationId);
    if (cached && cached.until > Date.now()) return cached.policy;

    const [row] = await this.db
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
    const policy: AuthPolicy = { ...DEFAULT_AUTH_POLICY, ...Object.fromEntries(changed) };
    this.cache.set(organizationId, { policy, until: Date.now() + CACHE_MS });
    return policy;
  }
}
