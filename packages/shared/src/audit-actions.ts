// Catálogo cerrado de acciones de auditoría (ADR-021 §4). Una acción que no está aquí no compila.
// La categoría sale del catálogo: el caso de uso pasa solo la acción.

export const AUDIT_CATEGORIES = ['domain', 'security'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_ACTIONS = {
  'auth.login_succeeded': 'security',
  'auth.locked': 'security',
  'auth.unlocked': 'security',
  'auth.suspicious_attempts': 'security',
  'auth.mfa_failed': 'security',
  'auth.mfa_suspicious_attempts': 'security',
  'auth.refresh_reuse_detected': 'security',
  'auth.logout_all': 'security',
  'auth.password_changed': 'security',
  'auth.password_reset': 'security',
  'mfa.enrolled': 'security',
  'mfa.recovery_codes_regenerated': 'security',
  'mfa.reset': 'security',
  'pin.set': 'security',
  'pin.locked': 'security',
  'pin.unlocked': 'security',
  'pin.authorization_granted': 'security',
  'station.registered': 'security',
  'station.revoked': 'security',
  'user.bootstrap_admin': 'security',
  'user.admin_created': 'security',
  'user.created': 'domain',
  'user.updated': 'domain',
  'user.deactivated': 'domain',
  'user.reactivated': 'domain',
  'role.created': 'domain',
  'role.updated': 'domain',
  'role.permissions_changed': 'domain',
  'role.assigned': 'domain',
  'role.unassigned': 'domain',
  'setting.changed': 'domain',
  'tax_rule.created': 'domain',
  'tax_rule.cancelled': 'domain',
  'stock.adjusted': 'domain',
  'purchase.created': 'domain',
  'sale.created': 'domain',
  'sale.below_margin_authorized': 'domain',
  'sale.voided': 'domain',
  'sale.returned': 'domain',
  'cash.closed': 'domain',
  'import.uploaded': 'domain',
  'import.locations_accepted': 'domain',
  'import.applied': 'domain',
  'import.reverted': 'domain',
  'quote.created': 'domain',
  'quote.converted': 'domain',
  'price.changed': 'domain',
  'product.created': 'domain',
  'product.updated': 'domain',
  'category.created': 'domain',
  'brand.created': 'domain',
  'margin_policy.changed': 'domain',
} as const satisfies Record<string, AuditCategory>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function auditCategoryOf(action: AuditAction): AuditCategory {
  return AUDIT_ACTIONS[action];
}
