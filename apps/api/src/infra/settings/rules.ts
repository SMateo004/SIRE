import { type Database, organizationSetting, type Transaction } from '@sisrep/db';
import {
  defaultRuleValues,
  parseRuleValue,
  RULE_SETTING_NAMES,
  RULE_SETTINGS,
  type RuleValues,
} from '@sisrep/shared';
import { and, eq, inArray } from 'drizzle-orm';

/**
 * Las reglas configurables de la organización (packages/shared/src/rule-settings.ts). Un valor que
 * falta o que no es uno de los permitidos vale el de por defecto.
 */
export async function readRuleValues(
  db: Database | Transaction,
  organizationId: string,
): Promise<RuleValues> {
  const rows = await db
    .select({ key: organizationSetting.key, value: organizationSetting.value })
    .from(organizationSetting)
    .where(
      and(
        eq(organizationSetting.organizationId, organizationId),
        inArray(
          organizationSetting.key,
          RULE_SETTING_NAMES.map((name) => RULE_SETTINGS[name].key),
        ),
      ),
    );
  const values = defaultRuleValues();
  const mutable = values as Record<string, string>;
  for (const name of RULE_SETTING_NAMES) {
    const row = rows.find((r) => r.key === RULE_SETTINGS[name].key);
    if (row) mutable[name] = parseRuleValue(name, row.value);
  }
  return values;
}
