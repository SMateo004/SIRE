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
  // `branchCode` y no `code`: ese nombre está reservado para secretos.
  organization: ['name', 'slug', 'status', 'businessType'],
  branch: ['branchCode', 'name', 'active'],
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
  // Transferencias (OLEADA 2): sin costos. items = productId y cantidades (pedido, enviado, recibido,
  // diferencia y su motivo).
  // Resolución de la diferencia (OLEADA 3): producto, acción, cantidad, lo que sigue pendiente y los
  // movimientos del kardex que dejó; nunca el costo ni la pérdida valorada.
  transfer: [
    'number',
    'status',
    'originBranchId',
    'destinationBranchId',
    'items',
    'resolutionId',
    'productId',
    'action',
    'quantity',
    'pending',
    'movementIds',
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
  // belowMinimum y belowMinimumBranchIds: el aviso de F13 confirmado. Sin márgenes: con el precio y
  // el margen se despeja el costo, y la auditoría no lleva costos (ADR-007).
  product_price: ['productId', 'price', 'priceStatus', 'belowMinimum', 'belowMinimumBranchIds'],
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
  // Reubicación (D-07): de qué zona a cuál y cuánto stock se movió. Sin costos.
  product_branch: ['productId', 'branchId', 'location', 'quantity'],
  category: ['name', 'parentId'],
  // Definición de atributos de producto (OLEADA 3): cómo se llama, de qué tipo es, qué valores admite y
  // a qué categorías aplica. Los valores de cada producto no van aquí.
  attribute_definition: [
    'key',
    'label',
    'dataType',
    'unitLabel',
    'options',
    'required',
    'filterable',
    'categoryIds',
  ],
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
