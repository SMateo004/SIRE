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
  'organization.created': 'domain',
  'organization.updated': 'domain',
  'organization.suspended': 'security',
  'organization.reactivated': 'security',
  'branch.created': 'domain',
  'branch.updated': 'domain',
  'branch.deactivated': 'domain',
  'branch.reactivated': 'domain',
  'support.session_started': 'security',
  'setting.changed': 'domain',
  'tax_rule.created': 'domain',
  'tax_rule.cancelled': 'domain',
  'stock.adjusted': 'domain',
  'stock.initial_recorded': 'domain',
  'stock.relocated': 'domain',
  'transfer.requested': 'domain',
  'transfer.sent': 'domain',
  'transfer.received': 'domain',
  'transfer.cancelled': 'domain',
  'transfer.difference_replenished': 'domain',
  'transfer.difference_written_off': 'domain',
  'transfer.difference_claimed': 'domain',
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
  'attribute.created': 'domain',
  'attribute.updated': 'domain',
  'attribute.deleted': 'domain',
  'brand.created': 'domain',
  'margin_policy.changed': 'domain',
} as const satisfies Record<string, AuditCategory>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function auditCategoryOf(action: AuditAction): AuditCategory {
  return AUDIT_ACTIONS[action];
}

// Acciones del admin de plataforma que no son de ninguna tienda (ADR-039). Las que sí lo son salen del
// catálogo de arriba y se copian a platform_audit_event.
export const PLATFORM_AUDIT_ACTIONS = [
  'platform.admin_created',
  'platform.admin_reset',
  'platform.login_succeeded',
  'platform.password_changed',
  'platform.mfa_enrolled',
  'platform.mfa_failed',
  'platform.recovery_codes_regenerated',
  'platform.refresh_reuse_detected',
  'platform.logout_all',
  'support.request',
] as const;
export type PlatformAuditAction = (typeof PLATFORM_AUDIT_ACTIONS)[number];
