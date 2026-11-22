import { Inject, Injectable } from '@nestjs/common';
import { type Database, organizationSetting, type Transaction } from '@sisrep/db';
import { roundDecimalHalfUp } from '@sisrep/shared';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { DEFAULT_SALE_SETTINGS, SALES_TAX_SETTING } from '../../sales/index.js';

// Ajustes de la organización que cambia el ADMIN sin tocar código (CLAUDE.md §3). Se guardan en
// organization_setting y cada cambio queda en la auditoría con el antes, el después y el motivo
// [SUPUESTO MW-11]: el historial de las tasas es el de la auditoría, no una tabla versionada.
export const EXCHANGE_RATE_SETTING = 'purchases.exchange_rate';

export interface TaxesView {
  iva: string;
  it: string;
  isDefault: boolean;
  updatedAt: string | null;
}

export interface ExchangeRateView {
  currency: 'USD';
  rate: string | null;
  updatedAt: string | null;
}

const rate4 = (text: string) => roundDecimalHalfUp(text, 4)!;

// jsonb no guarda el orden de las claves: se comparan con las claves ordenadas.
const canonical = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      )
    : value;
const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async taxes(organizationId: string): Promise<TaxesView> {
    const row = await this.read(this.db, organizationId, SALES_TAX_SETTING);
    const value = row?.value as { iva?: unknown; it?: unknown } | undefined;
    if (!row || typeof value?.iva !== 'string' || typeof value.it !== 'string') {
      const { iva, it } = DEFAULT_SALE_SETTINGS.taxes;
      return { iva: rate4(iva), it: rate4(it), isDefault: true, updatedAt: null };
    }
    return {
      iva: rate4(value.iva),
      it: rate4(value.it),
      isDefault: false,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async setTaxes(
    organizationId: string,
    input: { iva: string; it: string; reason: string },
  ): Promise<TaxesView> {
    const value = { iva: rate4(input.iva), it: rate4(input.it) };
    await this.write(organizationId, SALES_TAX_SETTING, value, input.reason);
    return this.taxes(organizationId);
  }

  async exchangeRate(organizationId: string): Promise<ExchangeRateView> {
    const row = await this.read(this.db, organizationId, EXCHANGE_RATE_SETTING);
    const value = row?.value as { rate?: unknown } | undefined;
    return {
      currency: 'USD',
      rate: typeof value?.rate === 'string' ? value.rate : null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  }

  async setExchangeRate(
    organizationId: string,
    input: { rate: string; reason: string },
  ): Promise<ExchangeRateView> {
    const value = { currency: 'USD', rate: rate4(input.rate) };
    await this.write(organizationId, EXCHANGE_RATE_SETTING, value, input.reason);
    return this.exchangeRate(organizationId);
  }

  private async read(db: Database | Transaction, organizationId: string, key: string) {
    const [row] = await db
      .select({ value: organizationSetting.value, updatedAt: organizationSetting.updatedAt })
      .from(organizationSetting)
      .where(
        and(
          eq(organizationSetting.organizationId, organizationId),
          eq(organizationSetting.key, key),
        ),
      );
    return row;
  }

  /** Escribe y audita; un valor igual al guardado no se escribe ni se audita. */
  private async write(organizationId: string, key: string, value: object, reason: string) {
    await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select({ value: organizationSetting.value })
        .from(organizationSetting)
        .where(
          and(
            eq(organizationSetting.organizationId, organizationId),
            eq(organizationSetting.key, key),
          ),
        )
        .for('update');
      if (current && sameJson(current.value, value)) return;
      await tx
        .insert(organizationSetting)
        .values({ organizationId, key, value })
        .onConflictDoUpdate({
          target: [organizationSetting.organizationId, organizationSetting.key],
          set: { value, updatedAt: sql`now()` },
        });
      await this.audit.record(tx, {
        action: 'setting.changed',
        entityType: 'organization_setting',
        entityId: organizationId,
        before: current ? { key, value: current.value } : null,
        after: { key, value },
        reason,
      });
    });
  }
}
