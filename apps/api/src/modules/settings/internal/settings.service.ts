import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type Database, organizationSetting, taxRule, type Transaction } from '@sisrep/db';
import {
  RULE_SETTING_NAMES,
  RULE_SETTINGS,
  type RuleSettingName,
  roundDecimalHalfUp,
} from '@sisrep/shared';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { readRuleValues } from '../../../infra/settings/index.js';
import { DEFAULT_SALE_SETTINGS, taxesAt } from '../../sales/index.js';

// Ajustes de la organización que cambia el ADMIN sin tocar código (CLAUDE.md §3).
// - IVA e IT: tabla tax_rule, versionada con vigencia (ADR-015). Un cambio es una vigencia nueva,
//   desde ya o programada; nunca en el pasado, para no contradecir ventas ya registradas. Hay a lo
//   sumo un cambio programado, y se puede anular antes de que empiece.
// - Tipo de cambio: organization_setting, con el historial en la auditoría [SUPUESTO MW-12].
export const EXCHANGE_RATE_SETTING = 'purchases.exchange_rate';

export interface TaxVersionView {
  iva: string;
  it: string;
  validFrom: string;
}

export interface TaxesView {
  iva: string;
  it: string;
  isDefault: boolean;
  validFrom: string | null;
  scheduled: TaxVersionView | null;
  history: (TaxVersionView & { reason: string; cancelled: boolean })[];
}

export interface ExchangeRateView {
  currency: 'USD';
  rate: string | null;
  updatedAt: string | null;
}

export interface RuleView {
  name: RuleSettingName;
  label: string;
  value: string;
  defaultValue: string;
  isDefault: boolean;
  options: { value: string; label: string }[];
}

export interface SettingsActor {
  organizationId: string;
  userId: string;
}

const HISTORY_LIMIT = 20;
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

const lockTaxes = (tx: Transaction, organizationId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('tax_rule:' || ${organizationId}))`);

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async taxes(organizationId: string, db: Database | Transaction = this.db): Promise<TaxesView> {
    const now = new Date();
    const [current, scheduled, rows] = await Promise.all([
      this.versionAt(db, organizationId, now),
      this.scheduledVersion(db, organizationId, now),
      db
        .select({
          name: taxRule.name,
          rate: taxRule.rate,
          validFrom: taxRule.validFrom,
          reason: taxRule.reason,
          active: taxRule.active,
        })
        .from(taxRule)
        .where(eq(taxRule.organizationId, organizationId))
        .orderBy(desc(taxRule.validFrom), desc(taxRule.createdAt))
        .limit(HISTORY_LIMIT * 2),
    ]);
    // Las dos filas de un cambio comparten valid_from y estado: se agrupan en una versión.
    const history: TaxesView['history'] = [];
    for (const row of rows) {
      const validFrom = row.validFrom.toISOString();
      let version = history.find((h) => h.validFrom === validFrom && h.cancelled === !row.active);
      if (!version) {
        version = { iva: '', it: '', validFrom, reason: row.reason, cancelled: !row.active };
        history.push(version);
      }
      if (row.name === 'IVA') version.iva = row.rate;
      else version.it = row.rate;
    }
    if (!current) {
      const { iva, it } = DEFAULT_SALE_SETTINGS.taxes;
      return {
        iva: rate4(iva),
        it: rate4(it),
        isDefault: true,
        validFrom: null,
        scheduled,
        history: history.slice(0, HISTORY_LIMIT),
      };
    }
    return { ...current, isDefault: false, scheduled, history: history.slice(0, HISTORY_LIMIT) };
  }

  /** Crea una vigencia nueva desde `validFrom` (por defecto, ya). */
  async setTaxes(
    actor: SettingsActor,
    input: { iva: string; it: string; reason: string; validFrom?: string | undefined },
  ): Promise<TaxesView> {
    const org = actor.organizationId;
    const value = { iva: rate4(input.iva), it: rate4(input.it) };
    return this.db.transaction(async (tx) => {
      await lockTaxes(tx, org);
      // El reloj de la API, el mismo que fecha la venta: así «desde ya» rige para la próxima venta.
      const nowDate = new Date();
      const validFrom = input.validFrom ? new Date(input.validFrom) : nowDate;
      if (validFrom.getTime() < nowDate.getTime()) {
        throw new PublicHttpError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TAX_VALID_FROM_PAST',
          'La vigencia no puede empezar en el pasado: las ventas ya registradas no cambian.',
        );
      }
      if (await this.scheduledVersion(tx, org, nowDate)) {
        throw new PublicHttpError(
          HttpStatus.CONFLICT,
          'TAX_CHANGE_SCHEDULED',
          'Ya hay un cambio de impuestos programado: anúlalo antes de programar otro.',
        );
      }
      const inForce = await this.versionAt(tx, org, validFrom);
      if (inForce && inForce.iva === value.iva && inForce.it === value.it) {
        return this.taxes(org, tx);
      }
      await tx.insert(taxRule).values(
        (['IVA', 'IT'] as const).map((name) => ({
          organizationId: org,
          name,
          rate: name === 'IVA' ? value.iva : value.it,
          validFrom,
          reason: input.reason,
          createdByUserId: actor.userId,
        })),
      );
      await this.audit.record(tx, {
        action: 'tax_rule.created',
        entityType: 'tax_rule',
        entityId: org,
        before: inForce ? { iva: inForce.iva, it: inForce.it, validFrom: inForce.validFrom } : null,
        after: { ...value, validFrom: validFrom.toISOString() },
        reason: input.reason,
      });
      return this.taxes(org, tx);
    });
  }

  /** Anula el cambio programado, que todavía no empezó. */
  async cancelScheduledTaxes(actor: SettingsActor, reason: string): Promise<TaxesView> {
    const org = actor.organizationId;
    return this.db.transaction(async (tx) => {
      await lockTaxes(tx, org);
      const now = new Date();
      const scheduled = await this.scheduledVersion(tx, org, now);
      if (!scheduled) {
        throw new PublicHttpError(
          HttpStatus.NOT_FOUND,
          'TAX_CHANGE_NOT_SCHEDULED',
          'No hay un cambio de impuestos programado.',
        );
      }
      await tx
        .update(taxRule)
        .set({
          active: false,
          cancelledAt: sql`now()`,
          cancelledByUserId: actor.userId,
          cancelReason: reason,
        })
        .where(
          and(
            eq(taxRule.organizationId, org),
            eq(taxRule.active, true),
            eq(taxRule.validFrom, new Date(scheduled.validFrom)),
          ),
        );
      await this.audit.record(tx, {
        action: 'tax_rule.cancelled',
        entityType: 'tax_rule',
        entityId: org,
        before: { ...scheduled },
        after: null,
        reason,
      });
      return this.taxes(org, tx);
    });
  }

  private async versionAt(
    db: Database | Transaction,
    organizationId: string,
    at: Date,
  ): Promise<TaxVersionView | null> {
    const taxes = await taxesAt(db, organizationId, at);
    if (!taxes) return null;
    const [row] = await db
      .select({ validFrom: taxRule.validFrom })
      .from(taxRule)
      .where(
        and(
          eq(taxRule.organizationId, organizationId),
          eq(taxRule.active, true),
          sql`${taxRule.validFrom} <= ${at}`,
        ),
      )
      .orderBy(desc(taxRule.validFrom))
      .limit(1);
    return { iva: taxes.iva, it: taxes.it, validFrom: row!.validFrom.toISOString() };
  }

  private async scheduledVersion(
    db: Database | Transaction,
    organizationId: string,
    now: Date,
  ): Promise<TaxVersionView | null> {
    const rows = await db
      .select({ name: taxRule.name, rate: taxRule.rate, validFrom: taxRule.validFrom })
      .from(taxRule)
      .where(
        and(
          eq(taxRule.organizationId, organizationId),
          eq(taxRule.active, true),
          gt(taxRule.validFrom, now),
        ),
      )
      .orderBy(taxRule.validFrom);
    if (rows.length === 0) return null;
    const first = rows[0]!.validFrom.getTime();
    const version = rows.filter((r) => r.validFrom.getTime() === first);
    return {
      iva: version.find((r) => r.name === 'IVA')?.rate ?? '',
      it: version.find((r) => r.name === 'IT')?.rate ?? '',
      validFrom: rows[0]!.validFrom.toISOString(),
    };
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

  /** Las reglas que el dueño todavía no decidió, con su valor vigente (nunca costos ni secretos). */
  async rules(organizationId: string): Promise<RuleView[]> {
    const values = await readRuleValues(this.db, organizationId);
    return RULE_SETTING_NAMES.map((name) => {
      const definition = RULE_SETTINGS[name];
      const labels = definition.valueLabels as Record<string, string>;
      return {
        name,
        label: definition.label,
        value: values[name],
        defaultValue: definition.defaultValue,
        isDefault: values[name] === definition.defaultValue,
        options: definition.values.map((value) => ({ value, label: labels[value]! })),
      };
    });
  }

  async setRule(
    organizationId: string,
    name: RuleSettingName,
    input: { value: string; reason: string },
  ): Promise<RuleView[]> {
    const definition = RULE_SETTINGS[name];
    if (!(definition.values as readonly string[]).includes(input.value)) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'RULE_VALUE_INVALID',
        'Ese valor no es una de las opciones de la regla.',
      );
    }
    await this.write(organizationId, definition.key, input.value, input.reason);
    return this.rules(organizationId);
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
  private async write(organizationId: string, key: string, value: unknown, reason: string) {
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
