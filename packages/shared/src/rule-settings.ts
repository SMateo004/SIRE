// Reglas de negocio que el dueño todavía no decidió y que el ADMIN puede cambiar sin tocar código
// (organization_setting, auditado). Cada una nace con el valor conservador: el comportamiento que el
// sistema ya tenía o, en la devolución entre sucursales (H2), el más estricto. La pregunta que
// cierra cada una está en docs/decisiones-pendientes.md.

export interface RuleSettingDefinition<V extends string = string> {
  /** Clave en organization_setting. */
  key: string;
  values: readonly V[];
  /** El valor mientras el ADMIN no lo cambie. */
  defaultValue: V;
  label: string;
  /** Qué hace cada valor, para la pantalla de configuración. */
  valueLabels: Record<V, string>;
}

export const RULE_SETTINGS = {
  marginScope: {
    key: 'pricing.margin_scope',
    values: ['ANY_BRANCH', 'CENTRAL_ONLY'],
    defaultValue: 'ANY_BRANCH',
    label: 'Dónde se juzga el margen al cambiar un precio',
    valueLabels: {
      ANY_BRANCH: 'Se avisa si el precio queda bajo el mínimo en cualquier sucursal con costo',
      CENTRAL_ONLY: 'Se avisa solo si queda bajo el mínimo en la sucursal central',
    },
  },
  voidWindow: {
    key: 'sales.void_window',
    values: ['ANY_DATE', 'SAME_DAY', 'OPEN_CASH'],
    defaultValue: 'ANY_DATE',
    label: 'Hasta cuándo se puede anular una venta',
    valueLabels: {
      ANY_DATE: 'Una venta de cualquier fecha',
      SAME_DAY: 'Solo una venta del día de hoy',
      OPEN_CASH: 'Solo si la caja de ese día todavía no se cerró',
    },
  },
  returnLocation: {
    key: 'sales.return_location',
    values: ['INDICATED', 'PRODUCT_ZONE'],
    defaultValue: 'INDICATED',
    label: 'Dónde se repone una devolución',
    valueLabels: {
      INDICATED: 'En la ubicación que indica quien devuelve (tiene que ser la del producto)',
      PRODUCT_ZONE: 'En la ubicación que el producto tiene hoy en la sucursal, sin elegir',
    },
  },
  returnPermission: {
    key: 'sales.return_permission',
    values: ['SALE_AND_RESTOCK_BRANCH', 'RESTOCK_BRANCH'],
    defaultValue: 'SALE_AND_RESTOCK_BRANCH',
    label: 'Permiso para devolver una venta de otra sucursal',
    valueLabels: {
      SALE_AND_RESTOCK_BRANCH:
        'Se pide venta.devolver en la sucursal de la venta y en la que repone (el más estricto)',
      RESTOCK_BRANCH: 'Se pide venta.devolver solo en la sucursal que repone',
    },
  },
} as const satisfies Record<string, RuleSettingDefinition>;

export type RuleSettingName = keyof typeof RULE_SETTINGS;
export type RuleValues = {
  [N in RuleSettingName]: (typeof RULE_SETTINGS)[N]['values'][number];
};

export const RULE_SETTING_NAMES = Object.keys(RULE_SETTINGS) as RuleSettingName[];

export const defaultRuleValues = (): RuleValues =>
  Object.fromEntries(
    RULE_SETTING_NAMES.map((name) => [name, RULE_SETTINGS[name].defaultValue]),
  ) as RuleValues;

export const ruleNameOfKey = (key: string): RuleSettingName | null =>
  RULE_SETTING_NAMES.find((name) => RULE_SETTINGS[name].key === key) ?? null;

/** El valor guardado si es uno de los permitidos; si no, el de por defecto (nunca se adivina). */
export function parseRuleValue<N extends RuleSettingName>(name: N, stored: unknown): RuleValues[N] {
  const definition = RULE_SETTINGS[name];
  return (definition.values as readonly unknown[]).includes(stored)
    ? (stored as RuleValues[N])
    : (definition.defaultValue as RuleValues[N]);
}
