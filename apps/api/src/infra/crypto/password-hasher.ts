import { hash, type Options, parseOptions, verify } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';

// ADR-019. `Algorithm` es un const enum de la librería y no se puede importar con isolatedModules:
// 2 = Argon2id.
const ARGON2ID = 2 as NonNullable<Options['algorithm']>;

export interface Argon2Params {
  algorithm: NonNullable<Options['algorithm']>;
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

// Mínimo recomendado por OWASP para argon2id. Se calibran (más memoria o pasadas) en el
// servidor de producción antes del piloto; los hashes viejos se regeneran al iniciar sesión.
export const ARGON2_PARAMS: Readonly<Argon2Params> = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

export class PasswordHasher {
  constructor(private readonly params: Readonly<Argon2Params> = ARGON2_PARAMS) {}

  hash(plain: string): Promise<string> {
    return hash(plain, this.params);
  }

  // Un hash ilegible o de otro formato cuenta como "no coincide", nunca como error visible.
  async verify(stored: string, plain: string): Promise<boolean> {
    try {
      return await verify(stored, plain);
    } catch {
      return false;
    }
  }

  // true si el hash se generó con parámetros más débiles que los vigentes.
  needsRehash(stored: string): boolean {
    try {
      const p = parseOptions(stored);
      return (
        p.algorithm !== this.params.algorithm ||
        p.memoryCost < this.params.memoryCost ||
        p.timeCost < this.params.timeCost ||
        p.parallelism !== this.params.parallelism
      );
    } catch {
      return true;
    }
  }
}

// Contraseña temporal para el primer ingreso (se cambia obligatoriamente): 20 caracteres,
// ~120 bits de entropía, sin caracteres que se confundan al copiarla.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function generateTemporaryPassword(length = 20): string {
  const bytes = randomBytes(length * 2);
  let out = '';
  for (const b of bytes) {
    // Rechazo de los valores que sesgarían la distribución (256 no es múltiplo del alfabeto).
    if (b >= Math.floor(256 / ALPHABET.length) * ALPHABET.length) continue;
    out += ALPHABET[b % ALPHABET.length];
    if (out.length === length) return out;
  }
  return out + generateTemporaryPassword(length - out.length);
}
