// ADR-021 §2: qué campos de cada entidad pueden ir en before/after. Un campo que no está aquí no se
// escribe, así una columna nueva nunca llega a la auditoría por accidente.

// Segunda barrera: si alguien agrega a una lista un campo con forma de secreto, el módulo no carga.
// "pin" y "code" van exactos para no bloquear nombres legítimos como el código de una sucursal.
const FORBIDDEN_SUBSTRINGS = ['password', 'secret', 'token', 'hash', 'totp'];
const FORBIDDEN_EXACT = ['pin', 'code', 'recoverycode', 'cookie'];

export function isForbiddenAuditField(field: string): boolean {
  const name = field.toLowerCase();
  return FORBIDDEN_EXACT.includes(name) || FORBIDDEN_SUBSTRINGS.some((s) => name.includes(s));
}

export function defineAuditAllowlists<const T extends Record<string, readonly string[]>>(
  lists: T,
): T {
  for (const [entity, fields] of Object.entries(lists)) {
    const forbidden = fields.filter(isForbiddenAuditField);
    if (forbidden.length > 0) {
      throw new Error(
        `La lista permitida de auditoría de ${entity} incluye campos secretos: ${forbidden.join(', ')}`,
      );
    }
  }
  return lists;
}

export const AUDIT_ALLOWLISTS = defineAuditAllowlists({
  app_user: ['username', 'fullName', 'status', 'roles', 'failedLoginCount'],
  role: ['name', 'description', 'scope', 'systemKey', 'permissions'],
  user_role_assignment: ['userId', 'roleId', 'branchId'],
  user_mfa: ['confirmedAt', 'failedCount', 'purpose', 'kind', 'sessionRevoked'],
  user_pin: ['failedCount', 'lockedUntil'],
  workstation: ['branchId', 'name', 'active', 'revokedAt'],
  organization_setting: ['key', 'value'],
  auth_session: ['activeBranchId', 'workstationId', 'revokedReason'],
  // Inventario y compras: sin costos, porque la auditoría la ve quien tiene auditoria.ver, que no
  // implica producto.ver_costo.
  stock_movement: ['type', 'productId', 'branchId', 'quantity', 'location', 'stockAfter'],
  purchase: [
    'branchId',
    'status',
    'itemCount',
    'extraCostCount',
    'supplierName',
    'supplierDocument',
  ],
  sale: ['number', 'total', 'belowMinimum', 'physicalInvoiceNumber', 'status'],
  sale_return: ['saleId', 'refundTotal', 'refundMethod'],
  cash_close: [
    'branchId',
    'businessDate',
    'expectedCash',
    'countedCash',
    'difference',
    'supersedesId',
  ],
  quote: ['number', 'total', 'saleId', 'saleNumber'],
  product_price: ['productId', 'price', 'priceStatus'],
  // Catálogo (2026-11-19). Los códigos van como "TIPO:valor" en una lista: "code" a secas es un
  // nombre prohibido de la lista de secretos, y un código de repuesto no es un secreto.
  product: [
    'sku',
    'name',
    'categoryId',
    'brandId',
    'unitId',
    'status',
    'attributes',
    'codes',
    'locations',
  ],
  category: ['name', 'parentId'],
  brand: ['name'],
  margin_policy: ['level', 'productId', 'categoryId', 'minMargin'],
  tax_rule: ['iva', 'it', 'validFrom'],
  import_batch: [
    'fileName',
    'status',
    'rowCount',
    'errorCount',
    'warningCount',
    'acceptedLocations',
    'cancelledMovements',
    'discontinuedProducts',
    'createdProducts',
    'skippedRows',
    'units',
    'movements',
  ],
});

export type AuditEntityType = keyof typeof AUDIT_ALLOWLISTS;
