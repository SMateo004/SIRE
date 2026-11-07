import { type SQL, sql } from 'drizzle-orm';
import { AttemptClock } from '../modules/auth/internal/credential-attempts.js';

// Reloj de ADR-023 para los tests: suelto, es el de la base; detenido, todos los intentos y los
// contadores ven el mismo instante, que el test avanza a mano en lugar de esperar.
export class FrozenAttemptClock extends AttemptClock {
  private at: Date | null = null;

  freeze(at: Date): void {
    this.at = at;
  }

  advance(ms: number): void {
    if (!this.at) throw new Error('El reloj no está detenido');
    this.at = new Date(this.at.getTime() + ms);
  }

  release(): void {
    this.at = null;
  }

  override now(): SQL {
    return this.at ? sql`${this.at.toISOString()}::timestamptz` : super.now();
  }
}
