// Mutaciones por regla de inventario y compras (A), de ventas (B), de catálogo (C), de roles (R), del
// buscador (S), de la web del mostrador (W), de C-7 (M-C7), de configuración (CF) y del reporte del
// día (RP). Cada mutación cambia una regla,
// corre los tests que la juzgan y anota cuáles fallan. El archivo se restaura siempre, también si el
// proceso se corta con un error. Una mutación de costeo recompila packages/shared antes y después.
//
//   node scripts/mutations.mjs              (desde apps/api; todas)
//   node scripts/mutations.mjs A-M01 B-M5   (solo esas)
//   node scripts/mutations.mjs --suite=int-sales | --list-integration-suites (scripts/mutation-select.mjs)
//
// Las de integración necesitan Docker (PostgreSQL con Testcontainers). Sale con código 1 si alguna
// mutación que no está marcada como "sobrevive por diseño" sobrevive.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseSelection } from './mutation-select.mjs';

const ROOT = resolve('../..');
const API = resolve('.');
const SALES = 'apps/api/src/modules/sales/internal';
const STOCK = 'apps/api/src/modules/inventory/internal/stock.service.ts';
const COSTING = 'packages/shared/src/costing.ts';
const CATALOG = 'apps/api/src/modules/catalog/internal';
const WEB = 'apps/web/src';
const RULES = `${WEB}/counter/rules.ts`;
const IMPORTER = 'apps/api/src/modules/catalog-import/internal';

const SUITES = {
  sales: { cwd: API, args: ['vitest', 'run', 'src/modules/sales'] },
  costing: {
    cwd: API,
    args: [
      'vitest',
      'run',
      'src/modules/purchases/costing.test.ts',
      'src/modules/inventory/movement-rules.test.ts',
    ],
    rebuildShared: true,
  },
  'int-purchases': {
    cwd: API,
    args: ['vitest', 'run', '--config', 'vitest.int.config.ts', 'src/modules/purchases'],
    integration: true,
  },
  'int-stock-page': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/inventory/stock-pagination.int.test.ts',
    ],
    integration: true,
  },
  'int-sales': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      '--no-file-parallelism',
      'src/modules/sales',
    ],
    integration: true,
  },
  'int-db': {
    cwd: resolve(ROOT, 'packages/db'),
    args: ['vitest', 'run', 'src/inventory.int.test.ts'],
    integration: true,
  },
  importer: {
    cwd: API,
    args: ['vitest', 'run', 'src/modules/catalog-import/normalize-row.test.ts'],
    rebuildShared: true,
  },
  'int-pricing': {
    cwd: API,
    args: ['vitest', 'run', '--config', 'vitest.int.config.ts', 'src/modules/pricing'],
    integration: true,
  },
  'int-roles': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      '--no-file-parallelism',
      'src/modules/access/companion-roles.int.test.ts',
      'src/cli/cli.int.test.ts',
      'src/cli/create-user.int.test.ts',
    ],
    integration: true,
    rebuildShared: true,
  },
  'int-org-permission': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/access/organization-permission-branch-role.int.test.ts',
    ],
    integration: true,
  },
  catalog: { cwd: API, args: ['vitest', 'run', 'src/modules/catalog'] },
  // Alta guiada: precio por margen y costo unitario con prorrateo (unitarios, sin base).
  'setup-pricing': {
    cwd: API,
    args: [
      'vitest',
      'run',
      'src/modules/sales/price-for-margin.test.ts',
      'src/modules/catalog/setup-cost.test.ts',
    ],
  },
  'int-guided': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog/guided-setup.int.test.ts',
    ],
    integration: true,
  },
  'int-catalog': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      '--no-file-parallelism',
      'src/modules/catalog',
    ],
    integration: true,
  },
  'int-db-schema': {
    cwd: resolve(ROOT, 'packages/db'),
    args: [
      'vitest',
      'run',
      '--no-file-parallelism',
      'src/schema.int.test.ts',
      'src/catalog-upgrade.int.test.ts',
    ],
    integration: true,
  },
  'int-db-roles': {
    cwd: resolve(ROOT, 'packages/db'),
    args: ['vitest', 'run', 'src/companion-roles-upgrade.int.test.ts'],
    integration: true,
  },
  // Toda la suite unitaria de la web: rápida, y una regla de permisos puede romper cualquier pantalla.
  web: { cwd: resolve(ROOT, 'apps/web'), args: ['vitest', 'run'] },
  'web-product': { cwd: resolve(ROOT, 'apps/web'), args: ['vitest', 'run', 'src/screens/product'] },
  'int-search': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog/catalog-search.int.test.ts',
    ],
    integration: true,
  },
  'int-settings': {
    cwd: API,
    args: ['vitest', 'run', '--config', 'vitest.int.config.ts', 'src/modules/settings'],
    integration: true,
  },
  'int-report': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/sales/daily-report.int.test.ts',
    ],
    integration: true,
  },
  'route-table': {
    cwd: API,
    args: ['vitest', 'run', 'src/modules/access/route-table.test.ts'],
  },
  'importer-rows': {
    cwd: API,
    args: ['vitest', 'run', 'src/modules/catalog-import/validate-rows.test.ts'],
  },
  'importer-compat': {
    cwd: API,
    args: [
      'vitest',
      'run',
      'src/modules/catalog-import/compatibility-rows.test.ts',
      'src/modules/catalog-import/demo-file.test.ts',
    ],
  },
  'int-import': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog-import/import-batch.int.test.ts',
    ],
    integration: true,
  },
  'int-import-bulk': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog-import/import-bulk.int.test.ts',
    ],
    integration: true,
  },
  'int-import-job': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog-import/import-apply-job.int.test.ts',
    ],
    integration: true,
  },
  'int-import-revert': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog-import/import-revert-job.int.test.ts',
    ],
    integration: true,
  },
  'api-db-pool': { cwd: API, args: ['vitest', 'run', 'src/infra/database'] },
  'int-seed-demo': {
    cwd: API,
    args: ['vitest', 'run', '--config', 'vitest.int.config.ts', 'src/cli/seed-demo.int.test.ts'],
    integration: true,
  },
  'int-import-http': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/catalog-import/import-http.int.test.ts',
    ],
    integration: true,
  },
  locks: {
    cwd: API,
    args: [
      'vitest',
      'run',
      'src/modules/inventory/lock-order.test.ts',
      'src/modules/purchases/purchase-locks.test.ts',
      'src/modules/sales/inventory-locks.test.ts',
    ],
  },
  'int-locks': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/purchases/purchase-locks.race.int.test.ts',
      'src/modules/sales/sales-locks.race.int.test.ts',
    ],
    integration: true,
  },
  'int-cash': {
    cwd: API,
    args: [
      'vitest',
      'run',
      '--config',
      'vitest.int.config.ts',
      'src/modules/sales/cash-close.int.test.ts',
    ],
    integration: true,
  },
};

// Las tres barreras de una salida en el kardex (cerrojo, comprobación previa y CHECK traducido).
const LOCK_FROM =
  "        and(eq(productCost.productId, input.productId), eq(productCost.branchId, input.branchId)),\n      )\n      .for('update');";
const LOCK_TO =
  '        and(eq(productCost.productId, input.productId), eq(productCost.branchId, input.branchId)),\n      );';
const CHECK_FROM = "if (!entry && addDecimals(stockBefore, quantity).startsWith('-')) {";
const CHECK_TO = "if (false && addDecimals(stockBefore, quantity).startsWith('-')) {";
const TRANSLATE_FROM =
  'if (isNegativeBalance(error)) throw insufficientStock(stockBefore, magnitude);';
const TRANSLATE_TO = 'if (false) throw insufficientStock(stockBefore, magnitude);';

// `from` y `to` pueden ser listas: varios reemplazos en el mismo archivo, todos o ninguno.
const M = (id, rule, file, from, to, suites, expect = 'MUERTA') => ({
  id,
  rule,
  file,
  from,
  to,
  suites,
  expect,
});

const MUTATIONS = [
  // --- A: costeo (reglas de ADR-004 desde C-4 y C-5) ---
  M(
    'A-M01',
    'Reparto redondeando al centavo en vez de truncar',
    COSTING,
    'value.toDecimalPlaces(AMOUNT_DECIMALS, Decimal.ROUND_DOWN)',
    'value.toDecimalPlaces(AMOUNT_DECIMALS, Decimal.ROUND_HALF_UP)',
    ['costing'],
  ),
  M(
    'A-M02',
    'Prorratear sin repartir los centavos que faltan',
    COSTING,
    'for (let i = 0; i < missingCents; i++) {',
    'for (let i = 0; i < 0; i++) {',
    ['costing'],
  ),
  M(
    'A-M03',
    'Centavos a la primera línea, no al mayor resto',
    COSTING,
    '.sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);',
    '.sort((a, b) => a.index - b.index);',
    ['costing'],
  ),
  M(
    'A-M03b',
    'Centavos al ítem de mayor valor (la regla anterior a C-4)',
    COSTING,
    'const order = exact\n    .map((value, index) => ({ index, remainder: value.minus(shares[index]!) }))',
    'const order = bases\n    .map((value, index) => ({ index, remainder: value }))',
    ['costing'],
  ),
  M(
    'A-M04',
    '"Por unidad" reparte por valor',
    COSTING,
    "extra.method === 'BY_VALUE' ? lineValue(line) : new Exact(line.quantity),",
    'lineValue(line),',
    ['costing'],
  ),
  M('A-M05', 'Costo real sin el prorrateo', COSTING, ".plus(allocated[i] ?? '0')", ".plus('0')", [
    'costing',
  ]),
  M(
    'A-M06',
    'Promedio calculado con Number y Math.round',
    COSTING,
    'return round(total.div(stock.plus(incoming)), UNIT_COST_DECIMALS);',
    'return (Math.round((Number(total.toString()) / (Number(position.stock) + Number(quantity))) * 10000) / 10000).toFixed(4);',
    ['costing'],
  ),
  M(
    'A-M07',
    'Costos unitarios mitad al par (la regla anterior a C-5)',
    COSTING,
    'value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);',
    'value.toDecimalPlaces(places, Decimal.ROUND_HALF_EVEN).toFixed(places);',
    ['costing'],
  ),
  M(
    'A-M08',
    'Promedio = último costo, sin ponderar',
    COSTING,
    'return round(total.div(stock.plus(incoming)), UNIT_COST_DECIMALS);',
    'return round(new Exact(unitCost), UNIT_COST_DECIMALS);',
    ['costing'],
  ),
  // --- A: stock ---
  M(
    'A-M09',
    'Signo de la salida invertido (unitario)',
    'apps/api/src/modules/inventory/internal/movement-rules.ts',
    'return `-${magnitude}`;',
    'return magnitude;',
    ['costing'],
  ),
  M(
    'A-M10',
    'Signo de la salida invertido (integración)',
    'apps/api/src/modules/inventory/internal/movement-rules.ts',
    'return `-${magnitude}`;',
    'return magnitude;',
    ['int-purchases'],
  ),
  M('A-M11', 'Sin cerrojo FOR UPDATE en el kardex', STOCK, LOCK_FROM, LOCK_TO, ['int-purchases']),
  M(
    'A-M12',
    'Sin comprobar el saldo antes de la salida',
    STOCK,
    CHECK_FROM,
    CHECK_TO,
    ['int-purchases'],
    'SOBREVIVE POR DISEÑO',
  ),
  M(
    'A-M13',
    'Sin cerrojo ni comprobación previa',
    STOCK,
    [LOCK_FROM, CHECK_FROM],
    [LOCK_TO, CHECK_TO],
    ['int-purchases'],
    // Muere desde el test de dos entradas simultáneas (corrida completa del 2026-11-19).
  ),
  M(
    'A-M14',
    'Sin cerrojo, sin comprobación y sin traducir el CHECK de saldo',
    STOCK,
    [LOCK_FROM, CHECK_FROM, TRANSLATE_FROM],
    [LOCK_TO, CHECK_TO, TRANSLATE_TO],
    ['int-purchases'],
  ),
  M(
    'A-M15',
    'El promedio no se actualiza tras una entrada',
    STOCK,
    '.set({ averageCost: averageAfter })',
    '.set({ averageCost: average })',
    ['int-purchases'],
  ),
  M(
    'A-M16',
    'La salida de venta se valora en 0',
    STOCK,
    "      case 'SALE_EXIT':\n        return average ?? '0';",
    "      case 'SALE_EXIT':\n        return '0';",
    ['int-purchases'],
  ),
  M(
    'A-M17',
    'El ajuste acepta un costo con promedio ya fijado',
    STOCK,
    '        if (average !== null) {\n          if (given !== null) throw notAllowed();',
    '        if (average !== null) {',
    ['int-purchases'],
  ),
  M(
    'A-M18',
    'Compra sin exigir compra.confirmar',
    'apps/api/src/modules/purchases/internal/purchase.service.ts',
    "for (const key of ['compra.registrar_costo', 'compra.confirmar'] as const) {",
    "for (const key of ['compra.registrar_costo'] as const) {",
    ['int-purchases'],
  ),
  M(
    'A-M19',
    'GET /compras/:id sin ocultar costos',
    'apps/api/src/modules/purchases/internal/purchase.controller.ts',
    "  @Get(':id')\n  @RequirePermission('compra.crear')\n  @SensitiveFields(PURCHASE_COST_VIEWERS, PURCHASE_COST_FIELDS)",
    "  @Get(':id')\n  @RequirePermission('compra.crear')",
    ['int-purchases'],
  ),
  M(
    'A-M20',
    'Acepta otra ubicación al dar de alta stock',
    STOCK,
    'if (wanted !== null && wanted !== current.code) {',
    'if (false) {',
    ['int-purchases'],
  ),
  M(
    'A-M21',
    'La base sin el CHECK de saldo no negativo',
    'packages/db/migrations/0014_inventory_purchasing.sql',
    '"location_id"),\n\tCONSTRAINT "stock_balance_not_negative" CHECK ("stock_balance"."quantity" >= 0)\n);',
    '"location_id")\n);',
    ['int-db'],
  ),

  // H1 (docs/informes/guia-revision-74.md): cerrojos de costo en orden de producto en compra,
  // anulación y devolución. Las unitarias juzgan el orden de las llamadas; la carrera real está en
  // purchase-locks.race.int.test.ts y sales-locks.race.int.test.ts
  // (pendiente de CI).
  M(
    'A-M22',
    'La compra no toma los cerrojos antes de sus movimientos',
    'apps/api/src/modules/purchases/internal/purchase.service.ts',
    '      await this.stock.lockProducts(\n',
    '      await (async (..._args: unknown[]) => {})(\n',
    ['locks', 'int-locks'],
  ),
  M(
    'A-M23',
    'Anular y devolver no toman los cerrojos antes de sus movimientos',
    `${SALES}/postgres/inventory-catalog.ts`,
    '      await stock.lockProducts(\n',
    '      await (async (..._args: unknown[]) => {})(\n',
    ['locks', 'int-locks'],
  ),
  M(
    'A-M24',
    'Cerrojos en el orden de las líneas, no por id',
    STOCK,
    'return [...new Set(productIds.map((id) => id.toLowerCase()))].sort();',
    'return [...new Set(productIds.map((id) => id.toLowerCase()))];',
    ['locks', 'int-locks'],
  ),

  // --- AN: anulación de una entrada [SUPUESTO IC-11], traída de feat/inventario-compras ---
  // AN-01 a AN-05 juzgan la función pura (costing.test.ts); AN-06 a AN-10, el servicio contra la API
  // y PostgreSQL. Eran A01–A10 en un script del scratchpad; ahora están versionadas.
  M(
    'AN-01',
    'La anulación suma en vez de restar',
    COSTING,
    'const value = stock.times(position.average).minus(outgoing.times(unitCost));',
    'const value = stock.times(position.average).plus(outgoing.times(unitCost));',
    ['costing'],
  ),
  M(
    'AN-02',
    'Retira al promedio, no al costo original',
    COSTING,
    'const value = stock.times(position.average).minus(outgoing.times(unitCost));',
    'const value = stock.times(position.average).minus(outgoing.times(position.average));',
    ['costing'],
  ),
  M(
    'AN-03',
    'Divide por el saldo de antes',
    COSTING,
    'return round(value.div(remaining), UNIT_COST_DECIMALS);',
    'return round(value.div(stock), UNIT_COST_DECIMALS);',
    ['costing'],
  ),
  M(
    'AN-04',
    'No rechaza el promedio negativo (función)',
    COSTING,
    '  if (value.isNegative()) return null;\n',
    '',
    ['costing'],
  ),
  M(
    'AN-05',
    'Con saldo 0 calcula igual',
    COSTING,
    'if (remaining.lte(0) || position.average === null) return position.average;',
    'if (position.average === null) return position.average;',
    ['costing'],
  ),
  M(
    'AN-06',
    'Anular una entrada no recalcula el promedio (la regla anterior)',
    STOCK,
    "const reversesEntry = input.type === 'CANCELLATION' && !entry;",
    'const reversesEntry = false;',
    ['int-purchases'],
  ),
  M(
    'AN-07',
    'No rechaza el promedio negativo (servicio)',
    STOCK,
    'if (reversesEntry && averageAfterCancel === null && average !== null) {',
    'if (false) {',
    ['int-purchases'],
  ),
  M('AN-08', 'Se puede anular dos veces', STOCK, '    if (already) {\n', '    if (false) {\n', [
    'int-purchases',
  ]),
  M(
    'AN-09',
    'Se puede anular una anulación',
    STOCK,
    "if (original.type === 'CANCELLATION') {",
    'if (false) {',
    ['int-purchases'],
  ),
  M(
    'AN-10',
    'La anulación no invierte el signo',
    STOCK,
    'quantity: reversedQuantity(decimalText(original.quantity)!),',
    'quantity: decimalText(original.quantity)!,',
    ['int-purchases'],
  ),
  // --- P: GET /stock sin producto, paginado [SUPUESTO IC-18] ---
  M(
    'P-01',
    'Orden sin desempate por id (no es total)',
    STOCK,
    '.orderBy(asc(product.name), asc(product.id), asc(branch.name), asc(branch.id))',
    '.orderBy(asc(product.name), asc(branch.name))',
    ['int-stock-page'],
  ),
  M(
    'P-02',
    'Sin la fila de más: nunca hay página siguiente',
    STOCK,
    '.limit(limit + 1);',
    '.limit(limit);',
    ['int-stock-page'],
  ),
  M(
    'P-03',
    'El cursor no se aplica: la misma página otra vez',
    STOCK,
    '!productId && after\n',
    'false && after\n',
    ['int-stock-page'],
  ),
  M(
    'P-04',
    'Un cursor ilegible se trata como primera página',
    'apps/api/src/modules/inventory/internal/stock.controller.ts',
    'if (query.cursor !== undefined && after === null) {',
    'if (false) {',
    ['int-stock-page'],
  ),
  M(
    'P-05',
    'Acepta cursor o limit junto con productId',
    'apps/api/src/modules/inventory/internal/stock.controller.ts',
    'if (query.productId && (query.cursor !== undefined || query.limit !== undefined)) {',
    'if (false) {',
    ['int-stock-page'],
  ),
  // --- C-6: importador ---
  M(
    'I-M01',
    'El importador vuelve a redondear mitad al par',
    'packages/shared/src/money.ts',
    '  return value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places);',
    '  return value.toDecimalPlaces(places, Decimal.ROUND_HALF_EVEN).toFixed(places);',
    ['importer'],
  ),
  // --- F13: precio aprobado ---
  M(
    'F-M1',
    'Fijar el precio no vuelve vendible al producto',
    'apps/api/src/modules/pricing/internal/pricing.service.ts',
    ".set({ priceStatus: 'SELLABLE' })",
    ".set({ priceStatus: 'PRICE_PENDING' })",
    ['int-pricing'],
  ),
  M(
    'F-M2',
    'El catálogo de ventas ignora el precio aprobado',
    `${SALES}/postgres/inventory-catalog.ts`,
    'return products.map((p) => ({ ...p, price: prices.get(p.id) ?? null }));',
    'return products.map((p) => ({ ...p, price: null }));',
    ['int-pricing'],
  ),
  M(
    'F-M3',
    'Fijar el precio con producto.ver en lugar de precio.editar',
    'apps/api/src/modules/pricing/internal/pricing.controller.ts',
    "@RequirePermission('precio.editar')",
    "@RequirePermission('producto.ver')",
    ['int-pricing'],
  ),
  M(
    'F-M4',
    'El precio vigente es el primero del historial, no el último',
    'apps/api/src/modules/pricing/internal/pricing.service.ts',
    '.orderBy(priceHistory.productId, desc(priceHistory.createdAt), desc(priceHistory.id));',
    '.orderBy(priceHistory.productId, priceHistory.createdAt, priceHistory.id);',
    ['int-pricing'],
  ),
  M(
    'P-M1',
    'Fijar el precio sin cerrojo del producto',
    'apps/api/src/modules/pricing/internal/pricing.service.ts',
    "          and(eq(product.id, input.productId), eq(product.organizationId, input.organizationId)),\n        )\n        .for('update');",
    '          and(eq(product.id, input.productId), eq(product.organizationId, input.organizationId)),\n        );',
    ['int-pricing'],
  ),
  // --- R: producto.ver del Vendedor por roles de organización (2026-11-19) ---
  M(
    'R-M1',
    'Un rol de organización sin permisos de sucursal abre todas las sucursales',
    'apps/api/src/modules/auth/internal/account-state.ts',
    '  ${userRoleAssignment.branchId} is null and exists (',
    '  ${userRoleAssignment.branchId} is null and true or exists (',
    ['int-roles'],
  ),
  M(
    'R-M2',
    'El seed no asigna los roles de organización',
    'apps/api/src/cli/seed-dev.ts',
    "(PROVISIONAL_COMPANION_ROLES[roleById.get(roleId)?.name ?? ''] ?? []).map((name) => {",
    '([] as string[]).map((name) => {',
    ['int-roles'],
  ),
  M(
    'R-M3',
    'producto.ver vuelve al rol de sucursal del Vendedor',
    'packages/shared/src/permissions.ts',
    "  seller: ['stock.ver', 'stock.ver_otras_sucursales', 'venta.crear'],",
    "  seller: ['producto.ver', 'stock.ver', 'stock.ver_otras_sucursales', 'venta.crear'],",
    ['int-roles'],
  ),
  M(
    'R-M4',
    'create-user no asigna los roles de organización',
    'apps/api/src/cli/create-user-core.ts',
    '    const companionNames = target.provisional\n      ? (PROVISIONAL_COMPANION_ROLES[target.name] ?? [])\n      : [];',
    '    const companionNames: readonly string[] = [];',
    ['int-roles'],
  ),
  M(
    'R-M5',
    '0017 deja los permisos de organización en los roles de sucursal',
    'packages/db/migrations/0017_provisional_companion_roles.sql',
    "  AND p.\"permission_key\" IN ('producto.ver', 'cliente.gestionar');",
    '  AND p."permission_key" IN (\'ninguno\');',
    ['int-db-roles'],
  ),
  M(
    'R-M6',
    'Un permiso de organización en un rol de sucursal vale para toda la organización',
    'apps/api/src/modules/access/internal/permission.service.ts',
    'if (row.branchId === null) entry.organization = true;\n      else entry.branches.add(row.branchId);',
    'entry.organization = true;\n      if (row.branchId !== null) entry.branches.add(row.branchId);',
    ['int-org-permission'],
  ),
  // --- D: migraciones de roles y catálogo, con los tests al estado posterior a 0017 (2026-11-19) ---
  M(
    'D-M1',
    '0003 no rellena system_key del rol de sistema',
    'packages/db/migrations/0003_rbac_workstation.sql',
    `"system_key" = CASE WHEN "is_system" THEN 'ADMIN' END;`,
    '"system_key" = NULL;',
    ['int-db-schema'],
  ),
  M(
    'D-M2',
    '0012 deja los permisos de costos y margen en los roles provisionales',
    'packages/db/migrations/0012_role_provisional_defaults.sql',
    "    'producto.ver_costo', 'margen.ver', 'compra.registrar_costo'",
    "    'ninguno'",
    ['int-db-schema'],
  ),
  M(
    'D-M3',
    '0012 no sube perm_version de quien perdió permisos',
    'packages/db/migrations/0012_role_provisional_defaults.sql',
    'UPDATE "app_user" SET "perm_version" = "perm_version" + 1',
    'UPDATE "app_user" SET "perm_version" = "perm_version"',
    ['int-db-schema'],
  ),
  M(
    'D-M4',
    '0013 toca datos existentes (intentos de PIN)',
    'packages/db/migrations/0013_catalog.sql',
    'FOR EACH ROW EXECUTE FUNCTION set_updated_at();\n--> statement-breakpoint\nCREATE TRIGGER attribute_definition_set_updated_at',
    'FOR EACH ROW EXECUTE FUNCTION set_updated_at();\n--> statement-breakpoint\nUPDATE "user_pin" SET "failed_count" = "failed_count" + 1;\n--> statement-breakpoint\nCREATE TRIGGER attribute_definition_set_updated_at',
    ['int-db-schema'],
  ),
  M(
    'D-M5',
    '0017 quita producto.ver también de roles de sucursal que no son provisionales',
    'packages/db/migrations/0017_provisional_companion_roles.sql',
    `WHERE p."role_id" = r."id" AND r."provisional" AND r."scope" = 'BRANCH'`,
    `WHERE p."role_id" = r."id" AND r."scope" = 'BRANCH'`,
    ['int-db-schema'],
  ),
  // --- C: catálogo (2026-11-19) ---
  M(
    'C-M01',
    'Alta con margen mínimo sin precio.editar',
    `${CATALOG}/products.service.ts`,
    'if (minMargin !== null && !actor.canEditMargins) throw marginPermissionRequired();',
    'if (minMargin !== null && false) throw marginPermissionRequired();',
    ['int-catalog'],
  ),
  M(
    'C-M02',
    'Edición del margen mínimo sin precio.editar',
    `${CATALOG}/products.service.ts`,
    'if (input.minMargin !== undefined && !actor.canEditMargins) throw marginPermissionRequired();',
    'if (input.minMargin !== undefined && false) throw marginPermissionRequired();',
    ['int-catalog'],
  ),
  M(
    'C-M03',
    'Otra ubicación en la misma sucursal se ignora en vez de rechazarse',
    `${CATALOG}/products.service.ts`,
    'if (current.code === code) continue;',
    'continue;',
    ['int-catalog'],
  ),
  M(
    'C-M04',
    'La ubicación virtual de tránsito se asigna a un producto',
    `${CATALOG}/products.service.ts`,
    "if (place!.kind !== 'ZONE') {",
    'if (false) {',
    ['int-catalog'],
  ),
  M(
    'C-M05',
    'Dos ubicaciones para la misma sucursal pasan la validación',
    `${CATALOG}/products.service.ts`,
    'if (branchIds.length !== locations.length) {',
    'if (false) {',
    ['int-catalog'],
  ),
  M(
    'C-M06',
    'Ubicación en una sucursal inactiva',
    `${CATALOG}/products.service.ts`,
    '          inArray(branch.id, branchIds),\n          eq(branch.active, true),\n',
    '          inArray(branch.id, branchIds),\n',
    ['int-catalog'],
  ),
  M(
    'C-M07',
    'Quitar un código que el producto no tiene no es error',
    `${CATALOG}/products.service.ts`,
    'if (removed.length === 0) {',
    'if (false) {',
    ['int-catalog'],
  ),
  M(
    'C-M08',
    'Categoría de tercer nivel',
    `${CATALOG}/catalog-settings.service.ts`,
    'if (parent.parentId !== null) {',
    'if (false) {',
    ['int-catalog'],
  ),
  M(
    'C-M09',
    'El interruptor se audita aunque no cambie',
    `${CATALOG}/catalog-settings.service.ts`,
    'if (current?.value === enabled) return;',
    '',
    ['int-catalog'],
  ),
  M(
    'C-M10',
    'Margen igual escrito distinto cuenta como cambio',
    `${CATALOG}/margin-policy.ts`,
    'sameRate(previous, minMargin)',
    'previous === minMargin',
    ['int-catalog'],
  ),
  M(
    'C-M11',
    'La auditoría de la edición lleva todos los campos, también los que no cambiaron',
    `${CATALOG}/products.service.ts`,
    '(key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),',
    '() => true,',
    ['int-catalog'],
  ),
  M(
    'C-M12',
    'Un atributo en null no se quita',
    `${CATALOG}/products.service.ts`,
    'if (value === null) delete merged[key];',
    'if (false) delete merged[key];',
    ['int-catalog'],
  ),
  M(
    'C-M13',
    'El atributo obligatorio de la categoría no se exige',
    `${CATALOG}/attributes.ts`,
    'if (rule.required && applies(rule, categoryId) && !(rule.key in attributes)) {',
    'if (false) {',
    ['catalog', 'int-catalog'],
  ),
  M(
    'C-M14',
    'Todo atributo aplica a todas las categorías',
    `${CATALOG}/attributes.ts`,
    'rule.categoryIds.length === 0 ||',
    'true ||',
    ['catalog'],
  ),
  M(
    'C-M15',
    'El margen del producto viaja sin margen.ver',
    `${CATALOG}/products.controller.ts`,
    "  'minMargin',\n  'globalMinMargin',",
    "  'globalMinMargin',",
    ['int-catalog'],
  ),
  M(
    'C-M16',
    'Un producto de otra organización se ve',
    `${CATALOG}/products.service.ts`,
    '.where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));',
    '.where(eq(product.id, productId));',
    ['int-catalog'],
  ),
  M(
    'C-M17',
    '0018 sin el índice de marca sin distinguir mayúsculas',
    'packages/db/migrations/0018_catalog_names_ci.sql',
    'CREATE UNIQUE INDEX "brand_org_lower_name_uq" ON "brand" USING btree ("organization_id",lower("name"));',
    'SELECT 1;',
    ['int-catalog'],
  ),
  M(
    'C-M18',
    'El interruptor con producto.ver en vez de configuracion.gestionar',
    `${CATALOG}/catalog-settings.controller.ts`,
    "@RequirePermission('configuracion.gestionar')",
    "@RequirePermission('producto.ver')",
    ['int-catalog'],
  ),
  M(
    'C-M19',
    'Tasas: los decimales no se completan a 4',
    `${CATALOG}/rates.ts`,
    "dec.padEnd(4, '0')",
    'dec',
    ['catalog'],
  ),
  M(
    'C-M21',
    'Editar el producto sin cerrojo',
    `${CATALOG}/products.service.ts`,
    ".where(and(eq(product.id, productId), eq(product.organizationId, organizationId)))\n          .for('update');",
    '.where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));',
    ['int-catalog'],
  ),
  // Defensa en profundidad: la ruta ya exige precio.editar, así que quitar el chequeo del servicio
  // no cambia lo que se ve por HTTP.
  M(
    'C-M20',
    'Margen de categoría sin el chequeo de precio.editar del servicio',
    `${CATALOG}/catalog-settings.service.ts`,
    '  ): Promise<{ categoryId: string; minMargin: string | null }> {\n    if (!actor.canEditMargins) throw marginPermissionRequired();',
    '  ): Promise<{ categoryId: string; minMargin: string | null }> {',
    ['int-catalog'],
    'SOBREVIVE POR DISEÑO',
  ),
  // --- B: ventas ---
  M(
    'B-M1',
    'Invertir la comparación de margen',
    `${SALES}/domain/sale.ts`,
    'belowMinimum: margin.lt(money(minimum.minMargin)),',
    'belowMinimum: margin.gt(money(minimum.minMargin)),',
    ['sales'],
  ),
  M(
    'B-M2',
    'Frontera: justo en el mínimo cuenta como bajo',
    `${SALES}/domain/sale.ts`,
    'belowMinimum: margin.lt(money(minimum.minMargin)),',
    'belowMinimum: margin.lte(money(minimum.minMargin)),',
    ['sales'],
  ),
  M(
    'B-M3',
    'Ignorar el interruptor: siempre apagado',
    `${SALES}/domain/sale.ts`,
    'if (!belowMinimum || !input.settings.belowMarginRequiresAuthorization) return null;',
    'if (!belowMinimum || true) return null;',
    ['sales'],
  ),
  M(
    'B-M4',
    'Ignorar el interruptor: siempre encendido',
    `${SALES}/domain/sale.ts`,
    'if (!belowMinimum || !input.settings.belowMarginRequiresAuthorization) return null;',
    'if (!belowMinimum) return null;',
    ['sales'],
  ),
  M(
    'B-M5',
    'Permitir la doble anulación',
    `${SALES}/domain/void-return.ts`,
    "if (sale.status === 'VOIDED') {\n    throw new SaleRuleError('SALE_ALREADY_VOIDED'",
    "if (false) {\n    throw new SaleRuleError('SALE_ALREADY_VOIDED'",
    ['sales'],
  ),
  M(
    'B-M6',
    'No congelar el costo: leer el costo vigente al consultar',
    `${SALES}/sales.service.ts`,
    'return { sale, returns: await ports.sales.returnsOf(actor.organizationId, id) };',
    `const current = await ports.inventory.stockForSale(actor.organizationId, sale.branchId, sale.lines.map((l) => l.productId));
      const lines = sale.lines.map((l) => ({ ...l, unitCost: current.find((s) => s.productId === l.productId)?.unitCost ?? l.unitCost }));
      return { sale: { ...sale, lines }, returns: await ports.sales.returnsOf(actor.organizationId, id) };`,
    ['sales'],
  ),
  M(
    'B-M7',
    'Devolver a la ubicación de la venta, no a la indicada',
    `${SALES}/domain/void-return.ts`,
    "locationId: request.locationId,\n      quantity,\n      unitCost: item.unitCost,\n      type: 'SALE_RETURN' as const,",
    "locationId: item.locationId,\n      quantity,\n      unitCost: item.unitCost,\n      type: 'SALE_RETURN' as const,",
    ['sales'],
  ),
  M(
    'B-M8',
    'No comprobar que la ubicación sea la del producto',
    `${SALES}/sales.service.ts`,
    'if (location !== null && location !== input.locationId) {',
    'if (false) {',
    ['sales'],
  ),
  M(
    'B-M9',
    'Precedencia: categoría antes que producto',
    `${SALES}/domain/margin.ts`,
    "const PRECEDENCE: readonly MarginLevel[] = ['PRODUCT', 'CATEGORY', 'GLOBAL'];",
    "const PRECEDENCE: readonly MarginLevel[] = ['CATEGORY', 'PRODUCT', 'GLOBAL'];",
    ['sales'],
  ),
  M(
    'B-M10',
    'Olvidar el IT en el margen (y en el precio por margen, que usa las mismas cargas)',
    `${SALES}/domain/margin.ts`,
    'return money(taxes.iva).plus(money(taxes.it));',
    'return money(taxes.iva);',
    ['sales'],
  ),
  M(
    'B-M11',
    'Descuento sin venta.descuento',
    `${SALES}/domain/sale.ts`,
    'if (discount.gt(0) && !input.canDiscount) {',
    'if (discount.gt(0) && false) {',
    ['sales'],
  ),
  M(
    'B-M12',
    'Anular fuera de la jornada (regla retirada el 2026-11-17)',
    null,
    null,
    null,
    [],
    'RETIRADA',
  ),
  M(
    'B-M13',
    'Devolver más de lo pendiente',
    `${SALES}/domain/void-return.ts`,
    'if (already + line.quantity > item.quantity) {',
    'if (line.quantity > item.quantity) {',
    ['sales'],
  ),
  M(
    'B-M14',
    'El empleado ve el costo al crear',
    `${SALES}/sales.controller.ts`,
    "  @RequirePermission('venta.crear')\n  @SensitiveFields('producto.ver_costo', COST_FIELDS)\n  @SensitiveFields('margen.ver', MARGIN_FIELDS)\n  @ApiDoc({\n    summary: 'Registra y cobra",
    "  @RequirePermission('venta.crear')\n  @SensitiveFields('margen.ver', MARGIN_FIELDS)\n  @ApiDoc({\n    summary: 'Registra y cobra",
    ['sales'],
  ),
  M(
    'B-M15',
    'Anular con venta.crear en lugar de venta.anular',
    `${SALES}/sales.controller.ts`,
    "@RequirePermission('venta.anular')",
    "@RequirePermission('venta.crear')",
    ['sales'],
  ),
  M(
    'B-M16',
    'Imprimir el nombre del producto sin escapar',
    `${SALES}/domain/print.ts`,
    '<td>${escapeHtml(line.name)}</td>',
    '<td>${line.name}</td>',
    ['sales'],
  ),
  M(
    'B-M17',
    'Movimiento de venta con signo positivo',
    `${SALES}/domain/sale.ts`,
    'quantity: -l.quantity,',
    'quantity: l.quantity,',
    ['sales'],
  ),
  // --- B: integración con el kardex ---
  M(
    'B-M18',
    'Leer el stock de la venta sin el cerrojo de costo',
    `${SALES}/postgres/inventory-catalog.ts`,
    "          .where(and(eq(productCost.productId, productId), eq(productCost.branchId, branchId)))\n          .for('update');",
    '          .where(and(eq(productCost.productId, productId), eq(productCost.branchId, branchId)));',
    ['int-sales'],
    'MUERTA',
  ),
  M(
    'B-M19',
    'La anulación no repone el kardex',
    `${SALES}/postgres/inventory-catalog.ts`,
    'for (const exit of exits) {',
    'for (const exit of exits.slice(0, 0)) {',
    ['int-sales'],
  ),
  M(
    'B-M20',
    'La devolución se valora al promedio, no al costo congelado',
    `${SALES}/postgres/inventory-catalog.ts`,
    '              unitCost: movement.unitCost,\n              location: place.code,',
    '              location: place.code,',
    ['int-sales'],
  ),
  M(
    'B-M21',
    'La venta deja de pasar por el kardex (no descuenta stock)',
    `${SALES}/postgres/inventory-catalog.ts`,
    "          case 'SALE':\n            await stock.recordMovement(tx, {",
    "          case 'SALE':\n            if (Math.random() > 2) await stock.recordMovement(tx, {",
    ['int-sales'],
  ),
  // --- C-7: costo real de la compra con compra.registrar_costo (CLAUDE.md §4) ---
  M(
    'M-C7',
    'Las rutas de compras ocultan el costo real a compra.registrar_costo',
    'apps/api/src/modules/purchases/internal/purchase.controller.ts',
    "const PURCHASE_COST_VIEWERS = ['producto.ver_costo', 'compra.registrar_costo'] as const;",
    "const PURCHASE_COST_VIEWERS = ['producto.ver_costo'] as const;",
    ['int-purchases'],
  ),
  // --- S: buscador del catálogo y permisos de /auth/me ---
  M(
    'S-01',
    'El costo viaja sin producto.ver_costo (vista WITH_COST para todos)',
    `${CATALOG}/search.controller.ts`,
    "withCost: await this.permissions.has(auth.account, 'producto.ver_costo'),",
    'withCost: true,',
    ['int-search'],
  ),
  M(
    'S-02',
    'La ubicación de otra sucursal se ve sin permiso',
    `${CATALOG}/search.service.ts`,
    'else if (others) visible.set(b.id, otherLocations);',
    'else if (others) visible.set(b.id, true);',
    ['int-search'],
  ),
  M(
    'S-03',
    'Otras sucursales se ven sin stock.ver_otras_sucursales',
    `${CATALOG}/search.service.ts`,
    'else if (others) visible.set(b.id, otherLocations);',
    'else visible.set(b.id, otherLocations);',
    ['int-search'],
  ),
  M(
    'S-04',
    'El costo real no es el de la sucursal activa',
    `${CATALOG}/search.service.ts`,
    'const active = own.find((s) => s.branchId === viewer.activeBranchId);',
    'const active = own[0];',
    ['int-search'],
  ),
  M(
    'S-05',
    'Parciales en todas las páginas, no solo en la primera',
    `${CATALOG}/search.service.ts`,
    '      offset === 0 && !onlyVehicle\n',
    '      true && !onlyVehicle\n',
    ['int-search'],
  ),
  M(
    'S-06',
    'Equivalentes de un producto inexistente: 200 vacío en vez de 404',
    `${CATALOG}/search.service.ts`,
    'if (exists.rows.length === 0) throw new NotFoundException();',
    'if (exists.rows.length < 0) throw new NotFoundException();',
    ['int-search'],
  ),
  M(
    'S-07',
    'Un código por prefijo cuenta como exacto',
    `${CATALOG}/search.service.ts`,
    'not m.is_exact as partial',
    'false as partial',
    ['int-search'],
  ),
  M(
    'S-08',
    '/auth/me evalúa los permisos de sucursal sin la sucursal activa',
    'apps/api/src/modules/auth/internal/auth.controller.ts',
    "const where = p.scope === 'BRANCH' ? branchId : null;",
    'const where = null;',
    ['int-search'],
  ),
  // --- W: web del mostrador (reglas de permisos y de margen de la interfaz) ---
  M(
    'W-01',
    'Compra sin exigir compra.confirmar',
    RULES,
    "need: { all: ['producto.ver', 'compra.crear', 'compra.registrar_costo', 'compra.confirmar'] },",
    "need: { all: ['producto.ver', 'compra.crear', 'compra.registrar_costo'] },",
    ['web'],
  ),
  M(
    'W-02',
    'Productos exige crear y editar a la vez',
    RULES,
    "need: { any: ['producto.crear', 'producto.editar'] } },",
    "need: { all: ['producto.crear', 'producto.editar'] } },",
    ['web'],
  ),
  M(
    'W-03',
    'El costo se muestra con margen.ver en vez de producto.ver_costo',
    RULES,
    "return permissions.includes('producto.ver_costo');",
    "return permissions.includes('margen.ver');",
    ['web'],
  ),
  M(
    'W-04',
    'La tarjeta muestra el costo real aunque falte producto.ver_costo',
    `${WEB}/screens/search/ProductCard.tsx`,
    '{showCost && realCost != null && (',
    '{realCost != null && (',
    ['web'],
  ),
  M(
    'W-05',
    'El costo real de la compra exige producto.ver_costo (antes de C-7)',
    RULES,
    "return canSeeCost(permissions) || permissions.includes('compra.registrar_costo');",
    'return canSeeCost(permissions);',
    ['web'],
  ),
  M(
    'W-06',
    'Sin venta.bajo_margen se pide el motivo en vez de un administrador',
    RULES,
    "if (error.code === 'BELOW_MARGIN_AUTHORIZATION_REQUIRED') return { kind: 'NEEDS_ADMIN' };",
    "if (error.code === 'BELOW_MARGIN_AUTHORIZATION_REQUIRED') return { kind: 'NEEDS_REASON' };",
    ['web'],
  ),
  M(
    'W-07',
    'Con venta.bajo_margen no se pide el motivo: se muestra como error',
    RULES,
    "if (error.code === 'BELOW_MARGIN_REASON_REQUIRED') return { kind: 'NEEDS_REASON' };",
    '',
    ['web'],
  ),
  M(
    'W-08',
    'Una venta bajo el mínimo (interruptor apagado) no se alerta',
    RULES,
    "return { kind: result.sale.belowMinimum ? 'DONE_BELOW_MARGIN' : 'DONE' };",
    "return { kind: 'DONE' };",
    ['web'],
  ),
  M(
    'W-09',
    'El motivo de la autorización no viaja en la venta',
    `${WEB}/screens/sale/SaleScreen.tsx`,
    '...(authorization && { belowMarginAuthorization: authorization }),',
    '...(authorization && {}),',
    ['web'],
  ),
  M(
    'W-10',
    'Una pantalla sin permiso muestra su contenido',
    `${WEB}/screens/counter/CounterLayout.tsx`,
    'const allowed = screens.some((s) => s.path === path);',
    'const allowed = true;',
    ['web'],
  ),
  M(
    'W-11',
    'Vender sin sucursal activa',
    `${WEB}/screens/counter/CounterLayout.tsx`,
    'needsBranch && me.activeBranchId === null ? (',
    'false ? (',
    ['web'],
  ),
  M(
    'W-12',
    'El margen mínimo del producto se ofrece sin precio.editar',
    `${WEB}/screens/product/ProductScreen.tsx`,
    "me.permissions.includes('precio.editar') && me.permissions.includes('margen.ver');",
    "me.permissions.includes('margen.ver') || true;",
    ['web'],
  ),
  M(
    'W-13',
    'Fijar el precio se ofrece sin precio.editar',
    `${WEB}/screens/product/ProductScreen.tsx`,
    "{me.permissions.includes('precio.editar') && (",
    '{true && (',
    ['web'],
  ),
  M(
    'W-14',
    'El enlace de edición aparece sin producto.editar',
    `${WEB}/screens/search/SearchScreen.tsx`,
    "const canEdit = me.permissions.includes('producto.editar');",
    'const canEdit = true;',
    ['web'],
  ),
  M(
    'W-15',
    'Equivalentes ofrecidos aunque haya stock',
    RULES,
    'return item.hasEquivalents && totalStock(item) === 0;',
    'return item.hasEquivalents;',
    ['web'],
  ),
  M(
    'W-16',
    'Se ofrecen equivalentes sin stock',
    `${WEB}/screens/search/SearchScreen.tsx`,
    'setFound(items.filter((i) => totalStock(i) > 0));',
    'setFound(items);',
    ['web'],
  ),
  M(
    'W-17',
    'La vista previa del costo real ignora los costos adicionales',
    RULES,
    'return realUnitCosts(lines, allocated);',
    "return realUnitCosts(lines, lines.map(() => '0'));",
    ['web'],
  ),
  M(
    'W-18',
    'El margen en porcentaje se envía mal escalado',
    RULES,
    'return money(text).div(100).toFixed(4);',
    'return money(text).div(10).toFixed(4);',
    ['web'],
  ),
  M(
    'W-19',
    'Venta y cotización dejan elegir productos sin precio aprobado',
    `${WEB}/screens/counter/ProductPicker.tsx`,
    'onlySellable = true,',
    'onlySellable = false,',
    ['web'],
  ),
  // --- CF: configuración (impuestos y tipo de cambio) ---
  M(
    'CF-01',
    'Cambiar impuestos con producto.ver en vez de configuracion.gestionar',
    'apps/api/src/modules/settings/internal/settings.controller.ts',
    "@Put('impuestos')\n  @HttpCode(200)\n  @RequirePermission('configuracion.gestionar')",
    "@Put('impuestos')\n  @HttpCode(200)\n  @RequirePermission('producto.ver')",
    ['int-settings'],
  ),
  M(
    'CF-02',
    'IVA más IT puede llegar a 100 %',
    'apps/api/src/modules/settings/internal/settings.controller.ts',
    'return iva === null || it === null || iva.plus(it).lt(1);',
    'return true;',
    ['int-settings'],
  ),
  M(
    'CF-03',
    'Un cambio de impuestos no se audita',
    'apps/api/src/modules/settings/internal/settings.service.ts',
    "await this.audit.record(tx, {\n        action: 'tax_rule.created',",
    "void this.audit;\n      ({\n        action: 'tax_rule.created',",
    ['int-settings'],
  ),
  M(
    'CF-04',
    'Fijar el tipo de cambio con producto.ver en vez de tipo_cambio.gestionar',
    'apps/api/src/modules/settings/internal/settings.controller.ts',
    "@Put('tipo-cambio')\n  @HttpCode(200)\n  @RequirePermission('tipo_cambio.gestionar')",
    "@Put('tipo-cambio')\n  @HttpCode(200)\n  @RequirePermission('producto.ver')",
    ['int-settings'],
  ),
  // --- TX: IVA e IT versionados con vigencia (ADR-015) ---
  M(
    'TX-01',
    'La venta toma la última vigencia aunque todavía no haya empezado',
    `${SALES}/postgres/postgres-ports.ts`,
    '        eq(taxRule.active, true),\n        lte(taxRule.validFrom, at),\n      ),',
    '        eq(taxRule.active, true),\n      ),',
    ['int-settings'],
  ),
  M(
    'TX-02',
    'Una vigencia puede empezar en el pasado',
    'apps/api/src/modules/settings/internal/settings.service.ts',
    'if (validFrom.getTime() < nowDate.getTime()) {',
    'if (false) {',
    ['int-settings'],
  ),
  M(
    'TX-03',
    'Más de un cambio programado a la vez',
    'apps/api/src/modules/settings/internal/settings.service.ts',
    'if (await this.scheduledVersion(tx, org, nowDate)) {',
    'if (false) {',
    ['int-settings'],
  ),
  M(
    'TX-04',
    '0019 deja anular una vigencia que ya empezó',
    'packages/db/migrations/0019_tax_rule.sql',
    'IF NOT (OLD.active AND NOT NEW.active AND OLD.valid_from > now()',
    'IF NOT (OLD.active AND NOT NEW.active',
    ['int-settings'],
  ),
  M(
    'TX-05',
    'La venta lee las tasas con el reloj de otro instante (fin de la época)',
    `${SALES}/sales.service.ts`,
    '      ports.settings.read(org, now),',
    '      ports.settings.read(org, new Date(0)),',
    ['int-settings'],
  ),
  M(
    'W-23',
    'La vigencia viaja sin el desfase de Bolivia',
    RULES,
    '? `${value}:00-04:00` : null;',
    '? `${value}:00` : null;',
    ['web'],
  ),
  // --- CC: cierre de caja real y forma de reintegro (MW-14) ---
  M(
    'CC-01',
    'Cerrar la caja con reporte.ver en vez de caja.cerrar',
    `${SALES}/cash.controller.ts`,
    "@RequirePermission('caja.cerrar')",
    "@RequirePermission('reporte.ver')",
    // Por HTTP no se distingue: el servicio vuelve a pedir caja.cerrar en la sucursal del cierre.
    // La tabla de rutas sí lo ve.
    ['int-cash', 'route-table'],
  ),
  M(
    'CC-02',
    'Un cierre con diferencia no exige motivo',
    `${SALES}/cash-close.service.ts`,
    "if (reason === null && (difference !== '0.00' || input.supersedesId)) {",
    'if (reason === null && input.supersedesId) {',
    ['int-cash'],
  ),
  M(
    'CC-03',
    'Un día cerrado se vuelve a cerrar sin reemplazar el cierre',
    `${SALES}/cash-close.service.ts`,
    'if (!input.supersedesId && current) {',
    'if (false) {',
    ['int-cash'],
  ),
  M(
    'CC-04',
    'Se corrige un cierre que no es el vigente',
    `${SALES}/cash-close.service.ts`,
    'if (input.supersedesId && current?.id !== input.supersedesId) {',
    'if (input.supersedesId && !current) {',
    ['int-cash'],
  ),
  M(
    'CC-05',
    'Toda devolución baja el efectivo esperado, aunque se reintegre por QR',
    `${SALES}/daily-report.service.ts`,
    "const expectedCash = two(cashNet.minus(refundsOf('CASH')));",
    'const expectedCash = two(cashNet.minus(sum(returns.rows.map((r) => r.total))));',
    ['int-cash'],
  ),
  // Defensa en profundidad: sin el trigger, el REVOKE sigue impidiendo a app_rw editar o borrar un
  // cierre, así que el test (que corre como app_rw) no lo ve. El trigger protege del dueño de la tabla.
  M(
    'CC-06',
    '0020 sin el trigger que hace inmutable el cierre',
    'packages/db/migrations/0020_cash_close.sql',
    'CREATE TRIGGER cash_close_immutable BEFORE UPDATE OR DELETE ON cash_close\n  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();\n--> statement-breakpoint\n',
    '',
    ['int-cash'],
    'SOBREVIVE POR DISEÑO',
  ),
  M(
    'CC-07',
    'La devolución guarda siempre efectivo, sin importar el reintegro pedido',
    `${SALES}/postgres/postgres-ports.ts`,
    '          refundMethod: record.refundMethod,',
    "          refundMethod: 'CASH',",
    ['int-cash'],
  ),
  M(
    'W-24',
    'Cerrar la caja se ofrece con reporte.ver',
    RULES,
    "return permissions.includes('caja.cerrar');",
    "return permissions.includes('caja.cerrar') || permissions.includes('reporte.ver');",
    ['web'],
  ),
  M(
    'W-25',
    'La corrección no dice qué cierre reemplaza',
    `${WEB}/screens/cash/CashScreen.tsx`,
    '...(current && { supersedesId: current.id }),',
    '',
    ['web'],
  ),
  // --- IM: importador, lote y aplicación a stock inicial (IMP-12 a IMP-24) ---
  M(
    'IM-01',
    'Aplicar sin el cerrojo del lote',
    `${IMPORTER}/import-batch.service.ts`,
    "const [batch] = options.lock ? await query.for('update') : await query;",
    'const [batch] = await query;',
    ['int-import'],
  ),
  M(
    'IM-02',
    'Un lote con errores se aplica',
    `${IMPORTER}/import-batch.service.ts`,
    "if (batch.status === 'WITH_ERRORS') {",
    'if (false) {',
    ['int-import'],
  ),
  M(
    'IM-03',
    'La aplicación crea productos sin movimiento de stock inicial',
    `${IMPORTER}/import-batch.service.ts`,
    '            .filter(({ row }) => Number(row.data.quantity) > 0);',
    '            .filter(() => false);',
    ['int-import'],
  ),
  M(
    'IM-04',
    'La cantidad 0 también genera movimiento',
    `${IMPORTER}/import-batch.service.ts`,
    '            .filter(({ row }) => Number(row.data.quantity) > 0);',
    '            .filter(({ row }) => Number(row.data.quantity) >= 0);',
    ['int-import'],
  ),
  M(
    'IM-05',
    'La aplicación no deja la auditoría única del lote',
    `${IMPORTER}/import-batch.service.ts`,
    "          action: 'import.applied',",
    "          action: 'import.applied_x',",
    ['int-import'],
  ),
  M(
    'IM-06',
    'Una fila con un código interno que ya existe crea otro producto',
    `${IMPORTER}/import-batch.service.ts`,
    '    );\n    const toCreate = rows.filter((r) => !matches.get(r.rowNumber)?.existingProductId);\n    const brandIds',
    '    );\n    const toCreate = rows;\n    const brandIds',
    ['int-import'],
  ),
  M(
    'IM-07',
    'Las marcas y categorías nuevas se crean sin aceptarlas',
    `${IMPORTER}/import-batch.service.ts`,
    "    if (notAccepted.length > 0) {\n      throw fail(\n        HttpStatus.CONFLICT,\n        kind === 'brand'",
    "    if (false) {\n      throw fail(\n        HttpStatus.CONFLICT,\n        kind === 'brand'",
    ['int-import'],
  ),
  M(
    'IM-08',
    'El total valorizado viaja sin producto.ver_costo',
    `${IMPORTER}/import-batch.service.ts`,
    '      ...(withCost && { totalCost: value.toDecimalPlaces(2).toFixed(2) }),',
    '      totalCost: value.toDecimalPlaces(2).toFixed(2),',
    ['int-import'],
  ),
  M(
    'IM-09',
    'El mismo archivo entra dos veces',
    `${IMPORTER}/import-batch.service.ts`,
    '    if (dup) {',
    '    if (false) {',
    ['int-import'],
  ),
  M(
    'IM-10',
    'Costo 0 aceptado al importar',
    `${IMPORTER}/validate-rows.ts`,
    'if (cost === null || !cost.gt(0)) {',
    'if (cost === null || cost.lt(0)) {',
    ['importer-rows'],
  ),
  M(
    'IM-11',
    'Un código sin letras ni números pasa la validación',
    `${IMPORTER}/validate-rows.ts`,
    "if (row[field] && normalizeImportCode(row[field]) === '') {",
    'if (false) {',
    ['importer-rows'],
  ),
  M(
    'IM-12',
    'Las ubicaciones nuevas se crean sin aceptarlas',
    `${IMPORTER}/import-batch.service.ts`,
    '    if (notAcceptedLocations.length > 0) {',
    '    if (false) {',
    ['int-import'],
  ),
  M(
    'IM-13',
    'En seco se listan como nuevas ubicaciones que ya existen',
    `${IMPORTER}/import-batch.service.ts`,
    '.filter(([code]) => !existing.has(code))',
    '.filter(() => true)',
    ['int-import'],
  ),
  // --- IE: endpoints del importador y reversión del lote (IMP-18 a IMP-27) ---
  M(
    'IE-01',
    'Revertir con importacion.ejecutar en vez de importacion.revertir',
    `${IMPORTER}/import.controller.ts`,
    "  @Post(':id/revertir')\n  @HttpCode(202)\n  @RequirePermission('importacion.revertir')",
    "  @Post(':id/revertir')\n  @HttpCode(202)\n  @RequirePermission('importacion.ejecutar')",
    // Por HTTP no se distingue: el servicio vuelve a pedir importacion.revertir.
    ['int-import-http', 'route-table'],
  ),
  M(
    'IE-02',
    'Se revierte aunque un producto del lote ya se haya vendido',
    `${IMPORTER}/import-batch.service.ts`,
    '    if (later.length > 0) {',
    '    if (false) {',
    ['int-import-http'],
  ),
  M(
    'IE-03',
    'La reversión deja activos los productos del lote',
    `${IMPORTER}/import-batch.service.ts`,
    ".set({ status: 'DISCONTINUED' })",
    ".set({ status: 'ACTIVE' })",
    ['int-import-http'],
  ),
  M(
    'IE-04',
    'Un lote se revierte dos veces',
    `${IMPORTER}/import-batch.service.ts`,
    "    if (batch.status !== 'APPLIED') {",
    "    if (batch.status !== 'APPLIED' && batch.status !== 'REVERTED') {",
    ['int-import-http'],
  ),
  // Defensa en profundidad: sin el cerrojo previo, cancelMovement toma el mismo cerrojo de costo por
  // producto, así que una venta concurrente igual queda antes o después. Lo único que cambia es el
  // error si la venta gana: INSUFFICIENT_STOCK en vez de IMPORT_REVERT_BLOCKED (los dos 409, saldo
  // coherente). El test de carrera no lo distingue.
  M(
    'IE-05',
    'La reversión no toma el cerrojo de costo de los productos',
    `${IMPORTER}/import-batch.service.ts`,
    '        order by product_id, branch_id\n        for update`);',
    '        order by product_id, branch_id`);',
    ['int-import-http'],
    'SOBREVIVE POR DISEÑO',
  ),
  M(
    'IE-06',
    'Se aceptan ubicaciones de un lote ya aplicado',
    `${IMPORTER}/import-batch.service.ts`,
    "      if (batch.status !== 'VALIDATED') {",
    '      if (false) {',
    ['int-import-http'],
  ),
  M(
    'IE-07',
    'El archivo del importador admite el doble del tope de 20 MB',
    'apps/api/src/app.ts',
    "{ parseAs: 'buffer', bodyLimit: IMPORT_LIMITS.maxFileBytes }",
    "{ parseAs: 'buffer', bodyLimit: IMPORT_LIMITS.maxFileBytes * 2 }",
    ['int-import-http'],
  ),
  M(
    'W-26',
    'Revertir un lote se ofrece con importacion.ejecutar',
    RULES,
    "return permissions.includes('importacion.revertir');",
    "return permissions.includes('importacion.revertir') || permissions.includes('importacion.ejecutar');",
    ['web'],
  ),
  M(
    'W-27',
    'La pantalla de importación muestra el total valorizado sin producto.ver_costo',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '{showCost && batch.summary.totalCost !== undefined && (',
    '{batch.summary.totalCost !== undefined && (',
    ['web'],
  ),
  // --- BQ: aplicación del lote por bloques (IMP-17) ---
  M(
    'BQ-01',
    'Cada bloque del lote pierde su última fila',
    `${IMPORTER}/import-batch.service.ts`,
    '          const chunk = toCreate.slice(start, start + this.applyChunkSize);',
    '          const chunk = toCreate.slice(start, start + this.applyChunkSize - 1);',
    ['int-import-bulk'],
  ),
  M(
    'BQ-02',
    'El stock inicial en bloque no deja historial de costo',
    `${STOCK}`,
    `      await tx.insert(costHistory).values(\n        chunk.map((item, i) => ({`,
    `      if (false) await tx.insert(costHistory).values(\n        chunk.map((item, i) => ({`,
    ['int-import-bulk'],
  ),
  M(
    'BQ-03',
    'El stock inicial en bloque deja la fila de costo sin promedio',
    `${STOCK}`,
    '            averageCost: averages[i]!,',
    '            averageCost: null,',
    ['int-import-bulk'],
  ),
  M(
    'BQ-04',
    'El stock inicial en bloque acepta un producto con historia en la sucursal',
    `${STOCK}`,
    '      if (costRows.length !== chunk.length) throw notNewProduct();',
    '      if (false) throw notNewProduct();',
    ['int-import-bulk'],
  ),
  M(
    'BQ-05',
    'El stock inicial en bloque entra en otra ubicación que la del producto',
    `${STOCK}`,
    '        if (normalizeLocation(item.location) !== place.code) {',
    '        if (false) {',
    ['int-import-bulk'],
  ),
  M(
    'BQ-06',
    'El stock inicial en bloque acepta cantidad 0',
    `${STOCK}`,
    '      if (!isEntry(item.quantity) || /^0*(\\.0*)?$/.test(item.quantity)) {',
    '      if (!isEntry(item.quantity)) {',
    ['int-import-bulk'],
  ),
  M(
    'BQ-07',
    'El alta en bloque no valida los atributos obligatorios de la categoría',
    `${CATALOG}/products.service.ts`,
    '      const result = validateAttributes({}, rules, categoryId);',
    '      const result = { ok: true as const, value: {}, issues: [] };',
    ['int-import-bulk'],
  ),
  M(
    'BQ-08',
    'Las filas del lote no quedan con su producto',
    `${IMPORTER}/import-batch.service.ts`,
    '            where r.id = v.row_id and r.batch_id = ${batchId}`);',
    '            where false and r.id = v.row_id and r.batch_id = ${batchId}`);',
    ['int-import-bulk'],
  ),
  M(
    'BQ-09',
    'Las filas quedan con el producto de otra fila',
    `${IMPORTER}/import-batch.service.ts`,
    '                        ${pgArrayLiteral(ids)}::uuid[]) as v(row_id, product_id)',
    '                        ${pgArrayLiteral([...ids].reverse())}::uuid[]) as v(row_id, product_id)',
    ['int-import-bulk'],
  ),
  // --- RP: reporte de ventas del día y cierre de caja ---
  M(
    'RP-01',
    'Las ventas anuladas suman a la caja y al total',
    `${SALES}/daily-report.service.ts`,
    "const completed = sales.rows.filter((s) => s.status === 'COMPLETED');",
    'const completed = sales.rows;',
    ['int-report'],
  ),
  M(
    'RP-02',
    'Las devoluciones no se restan del efectivo esperado',
    `${SALES}/daily-report.service.ts`,
    "const expectedCash = two(cashNet.minus(refundsOf('CASH')));",
    'const expectedCash = two(cashNet);',
    ['int-report'],
  ),
  M(
    'RP-03',
    'El costo del reporte viaja sin producto.ver_costo',
    `${SALES}/reports.controller.ts`,
    "@SensitiveFields('producto.ver_costo', ['cost'])",
    '',
    ['int-report'],
  ),
  M(
    'RP-04',
    'El reporte con venta.crear en vez de reporte.ver',
    `${SALES}/reports.controller.ts`,
    "@RequirePermission('reporte.ver')",
    "@RequirePermission('venta.crear')",
    ['int-report'],
  ),
  // --- W: configuración y caja en la web ---
  M(
    'W-20',
    'Los márgenes se ofrecen sin margen.ver',
    RULES,
    "margins: has('precio.editar') && has('margen.ver'),",
    "margins: has('precio.editar'),",
    ['web'],
  ),
  M(
    'W-21',
    'Impuestos sin configuracion.gestionar',
    RULES,
    "taxes: has('configuracion.gestionar'),",
    'taxes: true,',
    ['web'],
  ),
  M(
    'W-22',
    'La caja muestra el costo sin producto.ver_costo',
    `${WEB}/screens/cash/CashScreen.tsx`,
    'showCost && report.summary.cost !== undefined',
    'report.summary.cost !== undefined',
    ['web'],
  ),
  // --- J: aplicación del lote en segundo plano (MW-20) ---
  M(
    'J-01',
    'El progreso de la aplicación no se escribe',
    `${IMPORTER}/import-batch.service.ts`,
    '      .set({ processedRows, totalRows })',
    '      .set({ totalRows })',
    ['int-import-job'],
  ),
  M(
    'J-02',
    'El segundo pedido del mismo lote no se traduce a 409',
    `${IMPORTER}/import-batch.service.ts`,
    `      if (isUniqueViolation(error, 'import_apply_job_active_uq')) {`,
    '      if (false) {',
    ['int-import-job'],
  ),
  M(
    'J-03',
    '0024 sin el índice de un solo trabajo en curso por lote',
    `packages/db/migrations/0024_import_apply_job.sql`,
    `CREATE UNIQUE INDEX "import_apply_job_active_uq" ON "import_apply_job" USING btree ("batch_id") WHERE "import_apply_job"."status" IN ('QUEUED', 'RUNNING');--> statement-breakpoint\n`,
    '',
    ['int-import-job'],
  ),
  M(
    'J-04',
    'Un trabajo huérfano no se da por interrumpido',
    `${IMPORTER}/import-batch.service.ts`,
    '    const mine = [...this.running.keys()];',
    `    return;\n    const mine = [...this.running.keys()];`,
    ['int-import-job'],
  ),
  M(
    'J-05',
    'Se da por huérfano también el trabajo que corre en este proceso',
    `${IMPORTER}/import-batch.service.ts`,
    '          mine.length > 0 ? notInArray(importApplyJob.id, mine) : undefined,',
    '          undefined,',
    ['int-import-job'],
  ),
  M(
    'J-06',
    'La falla del trabajo guarda el mensaje interno',
    `${IMPORTER}/import-batch.service.ts`,
    '          errorMessage: known ? error.publicMessage : JOB[kind].failedMessage,',
    '          errorMessage: known ? error.publicMessage : String(error),',
    ['int-import-job'],
  ),
  M(
    'J-07',
    'El éxito del trabajo no se escribe en la transacción de la aplicación',
    `${IMPORTER}/import-batch.service.ts`,
    `        if (job) {\n          // En la misma transacción`,
    `        if (false) {\n          // En la misma transacción`,
    ['int-import-job'],
  ),
  M(
    'J-08',
    'Sin ensayo: lo que el lote no cumple llega como trabajo fallido y no como 409',
    `${IMPORTER}/import-batch.service.ts`,
    '      const plan = await this.prepareApply(tx, actor, batchId, input, { lock: false });\n      return plan.toCreate.length;',
    '      return 0;',
    ['int-import-job'],
  ),
  M(
    'J-09',
    'El progreso cuenta el bloque anterior',
    `${IMPORTER}/import-batch.service.ts`,
    '            await this.reportProgress(job.jobId, start + chunk.length, toCreate.length);',
    '            await this.reportProgress(job.jobId, start, toCreate.length);',
    ['int-import-job'],
  ),
  M(
    'J-10',
    'Consultar la aplicación con producto.ver',
    `${IMPORTER}/import.controller.ts`,
    `  @Get(':id/aplicacion')\n  @RequirePermission('importacion.ejecutar')`,
    `  @Get(':id/aplicacion')\n  @RequirePermission('producto.ver')`,
    ['route-table'],
  ),
  // --- Importación: progreso de la aplicación en segundo plano (MW-20) ---
  M(
    'W-30',
    'Una aplicación en curso no se vuelve a consultar',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '    if (!job || !isActive(job)) return;',
    '    return;',
    ['web'],
  ),
  M(
    'W-31',
    'Al terminar la aplicación no se vuelve a leer el lote',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '          if (!isActive(next)) onChanged();',
    '',
    ['web'],
  ),
  M(
    'W-32',
    'Aplicar sigue habilitado mientras el lote se aplica',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '            disabled={busy || isActive(job) || pendingLocations.length > 0}',
    '            disabled={busy || pendingLocations.length > 0}',
    ['web'],
  ),
  M(
    'W-33',
    'Al abrir un lote no se busca su aplicación en curso',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '      (j) => mounted && setJob(j),',
    '      (j) => mounted && j && undefined,',
    ['web'],
  ),
  M(
    'W-34',
    'La falla de la aplicación no se muestra',
    `${WEB}/screens/import/ImportScreen.tsx`,
    `        {notice || (job?.status === 'FAILED' ? job.error?.message : '')}`,
    '        {notice}',
    ['web'],
  ),
  // --- R: reversión del lote en segundo plano (MW-21) ---
  M(
    'R-01',
    'La reversión no informa progreso por bloque',
    `${IMPORTER}/import-batch.service.ts`,
    `          await this.reportProgress(job.jobId, done, total);\n`,
    '',
    ['int-import-revert'],
  ),
  M(
    'R-02',
    'El éxito de la reversión no se escribe en su transacción',
    `${IMPORTER}/import-batch.service.ts`,
    `      if (job) {\n        // Como al aplicar`,
    `      if (false) {\n        // Como al aplicar`,
    ['int-import-revert'],
  ),
  M(
    'R-03',
    'Sin ensayo: lo que impide revertir llega como trabajo fallido y no como 409',
    `${IMPORTER}/import-batch.service.ts`,
    `      const plan = await this.prepareRevert(tx, actor, batchId, { lock: false });\n      return plan.movementIds.length;`,
    '      return 0;',
    ['int-import-revert'],
  ),
  M(
    'R-04',
    'El segundo pedido de reversión dice que el lote se está aplicando',
    `${IMPORTER}/import-batch.service.ts`,
    `    busyCode: 'IMPORT_BATCH_REVERTING',`,
    `    busyCode: 'IMPORT_BATCH_APPLYING',`,
    ['int-import-revert'],
  ),
  M(
    'R-05',
    'Una reversión huérfana se informa como aplicación interrumpida',
    `${IMPORTER}/import-batch.service.ts`,
    `      sql\`case \${importApplyJob.kind} when 'REVERT' then \${revert}::text else \${apply}::text end\`;`,
    '      sql`${apply}::text`;',
    ['int-import-revert'],
  ),
  M(
    'R-06',
    'La consulta de un trabajo no distingue aplicar de revertir',
    `${IMPORTER}/import-batch.service.ts`,
    '      .where(and(eq(importApplyJob.batchId, batchId), eq(importApplyJob.kind, kind)))',
    '      .where(eq(importApplyJob.batchId, batchId))',
    ['int-import-revert'],
  ),
  M(
    'R-07',
    'El progreso de la reversión solo se informa al final',
    `${IMPORTER}/import-batch.service.ts`,
    '        if (job && (done % this.revertChunkSize === 0 || done === total)) {',
    '        if (job && done === total) {',
    ['int-import-revert'],
  ),
  M(
    'R-08',
    'Consultar la reversión con importacion.ejecutar',
    `${IMPORTER}/import.controller.ts`,
    `  @Get(':id/reversion')\n  @RequirePermission('importacion.revertir')`,
    `  @Get(':id/reversion')\n  @RequirePermission('importacion.ejecutar')`,
    ['route-table'],
  ),
  // --- Importación: progreso de la reversión en segundo plano (MW-21) ---
  M(
    'W-37',
    'Una reversión en curso no se vuelve a consultar',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '    if (!running || !isActive(running)) return;',
    '    return;',
    ['web'],
  ),
  M(
    'W-38',
    'Al terminar la reversión no se vuelve a leer el historial',
    `${WEB}/screens/import/ImportScreen.tsx`,
    `          if (next.status === 'SUCCEEDED' || next.status === 'FAILED') onReverted();`,
    '',
    ['web'],
  ),
  M(
    'W-39',
    'La falla de la reversión no se muestra',
    `${WEB}/screens/import/ImportScreen.tsx`,
    `          if (next.status === 'FAILED')\n            setNotice(next.error?.message ?? 'No se pudo revertir el lote.');`,
    '',
    ['web'],
  ),
  M(
    'W-40',
    'Revertir sigue habilitado mientras el lote se revierte',
    `${WEB}/screens/import/ImportScreen.tsx`,
    '      submitting={sending || isActive(running)}',
    '      submitting={sending}',
    ['web'],
  ),
  // --- Configuración: la carga no pisa lo que el usuario ya editó ---
  M(
    'W-35',
    'La carga tardía de la configuración pisa lo que el usuario ya editó',
    `${WEB}/screens/config/ConfigScreen.tsx`,
    '      if (!edited.current) setValue(next);',
    '      setValue(next);',
    ['web'],
  ),
  M(
    'W-36',
    'La carga no inicializa los campos que el usuario no tocó',
    `${WEB}/screens/config/ConfigScreen.tsx`,
    '      if (!edited.current) setValue(next);',
    '      if (false) setValue(next);',
    ['web'],
  ),
  M(
    'SD-01',
    'El seed de demostración vuelve a crear los productos que ya existen',
    'apps/api/src/cli/seed-demo-core.ts',
    '      if (existing.has(sku)) continue;\n',
    '',
    ['int-seed-demo'],
  ),
  M(
    'SD-02',
    'El seed de demostración fija precios por debajo del margen mínimo',
    'apps/api/src/cli/seed-demo-core.ts',
    'BigInt(Math.round(Number(minMargin) * 100)) + 8n;',
    'BigInt(Math.round(Number(minMargin) * 100)) - 8n;',
    ['int-seed-demo'],
  ),
  M(
    'DB-01',
    'El pool de la API vuelve a esperar una conexión solo lo que espera el chequeo de salud',
    'apps/api/src/infra/database/database.module.ts',
    'connectionTimeoutMillis: POOL_CONNECT_TIMEOUT_MS',
    'connectionTimeoutMillis: HEALTH_TIMEOUT_MS',
    ['api-db-pool'],
  ),
  M(
    'C-M22',
    'El resumen de un lote con errores vuelve a multiplicar la cantidad ilegible',
    `${IMPORTER}/validate-rows.ts`,
    "return quantity && QUANTITY.test(quantity) ? quantity : '0';",
    "return quantity ?? '0';",
    ['int-import'],
  ),
  M(
    'B-M22',
    'La venta convertida desde una cotización vuelve a quedar a nombre de quien la convierte',
    `${SALES}/quotes.service.ts`,
    '        sellerUserId: quote.sellerUserId,\n',
    '',
    ['sales'],
  ),
  M(
    'B-M23',
    'La venta ignora el autor que le pasa la conversión',
    `${SALES}/sales.service.ts`,
    'sellerUserId: options.sellerUserId ?? actor.userId,',
    'sellerUserId: actor.userId,',
    ['sales'],
  ),
  M(
    'B-M24',
    'Buscar una venta por número no pide venta.crear en su sucursal',
    `${SALES}/sales.service.ts`,
    "if (!sale || !(await actor.can('venta.crear', sale.branchId))) throw saleNotFound();\n      return { sale, returns: await ports.sales.returnsOf(actor.organizationId, sale.id) };",
    'if (!sale) throw saleNotFound();\n      return { sale, returns: await ports.sales.returnsOf(actor.organizationId, sale.id) };',
    ['sales'],
  ),
  M(
    'C-M23',
    'Un código de la hoja Compatibilidad que tienen varios productos se asigna al primero',
    `${IMPORTER}/compatibility-rows.ts`,
    'if (owners.size > 1) {',
    'if (false) {',
    ['importer-compat'],
  ),
  M(
    'C-M24',
    'Aplicar crea vehículos nuevos sin que se hayan aceptado',
    `${IMPORTER}/import-batch.service.ts`,
    "    if (notAccepted.length > 0) {\n      throw fail(\n        HttpStatus.CONFLICT,\n        'IMPORT_NEW_VEHICLES_NOT_ACCEPTED',",
    "    if (false) {\n      throw fail(\n        HttpStatus.CONFLICT,\n        'IMPORT_NEW_VEHICLES_NOT_ACCEPTED',",
    ['int-import'],
  ),
  M(
    'C-M25',
    'Aplicar no vincula los productos con sus vehículos',
    `${IMPORTER}/import-batch.service.ts`,
    'if (fits.length > 0) {',
    'if (false) {',
    ['int-import'],
  ),
  M(
    'S-09',
    'La búsqueda con vehículo ignora el año',
    `${CATALOG}/search.service.ts`,
    '${fitting.year === null ? sql`` : sql`and ${fitting.year}::smallint between v.year_from and v.year_to`})`);',
    '${sql``})`);',
    ['int-search'],
  ),
  M(
    'S-10',
    'La búsqueda no reconoce el vehículo en el texto',
    `${CATALOG}/search.service.ts`,
    'const detected = query.vehicleId ? null : await this.detectVehicle(organizationId, query.q);',
    'const detected = null;',
    ['int-search'],
  ),
  M(
    'S-11',
    'Con un vehículo reconocido, el modelo queda en el texto que se busca en el nombre',
    `${CATALOG}/search.service.ts`,
    '!(at >= 0 && i >= at && i < at + model.length) &&',
    'true &&',
    ['catalog'],
  ),
  M(
    'W-41',
    'La devolución manda la ubicación de la primera línea, no la de la devuelta',
    `${WEB}/screens/reversal/ReversalScreen.tsx`,
    'locationId: line.locationId,',
    'locationId: sale.lines[0]!.locationId,',
    ['web'],
  ),
  M(
    'W-42',
    'Anular la venta sin pasar por la confirmación',
    `${WEB}/screens/reversal/ReversalScreen.tsx`,
    '    setConfirming(true);\n  }',
    '    void confirm();\n  }',
    ['web'],
  ),
  M(
    'W-43',
    'La pantalla Anular o devolver aparece sin venta.anular ni venta.devolver',
    RULES,
    "('any' in need ? need.any.some((p) => permissions.includes(p)) : true)",
    'true',
    ['web'],
  ),
  // --- AP: alta guiada (docs/informes/alta-producto.md) ---
  M(
    'W-AP1',
    'La lista de lo que falta no pide la ubicación',
    `${WEB}/screens/product/guided-rules.ts`,
    "if (draft.location.trim() === '') missing.push('Ubicación');",
    '',
    ['web-product'],
  ),
  M(
    'W-AP2',
    '«Crear producto» se habilita aunque el precio quede bajo el margen mínimo',
    `${WEB}/screens/product/GuidedCreate.tsx`,
    "missing.length > 0 || ownMarginError !== '' || quoting || !quote || belowMinimum || sending;",
    "missing.length > 0 || ownMarginError !== '' || quoting || !quote || sending;",
    ['web-product'],
  ),
  M(
    'W-AP3',
    'El costo unitario que se muestra ignora la aduana',
    `${WEB}/screens/product/guided-rules.ts`,
    'const extras = [draft.freight, draft.customs, draft.other].map(extraInput);',
    'const extras = [draft.freight, draft.other].map(extraInput);',
    ['web-product'],
  ),
  M(
    'W-AP4',
    'Con una zona nueva no se manda la marca newZone',
    `${WEB}/screens/product/GuidedCreate.tsx`,
    '...(zone === NEW_ZONE ? { newZone: true } : {}),',
    '',
    ['web-product'],
  ),
  M(
    'W-AP5',
    'El alta manda el precio escrito y no el que calculó la API',
    `${WEB}/screens/product/GuidedCreate.tsx`,
    '      otherCosts: extraInput(other),\n      price: quote.price,',
    '      otherCosts: extraInput(other),\n      price: purchaseCostInput(salePrice),',
    ['web-product'],
  ),
  M(
    'AP-M1',
    'Precio por margen redondeado mitad hacia arriba: el margen puede quedar bajo el objetivo',
    `${SALES}/domain/margin.ts`,
    'return cost.div(left).toDecimalPlaces(4, MoneyDecimal.ROUND_UP);',
    'return cost.div(left).toDecimalPlaces(4, MoneyDecimal.ROUND_HALF_UP);',
    ['setup-pricing'],
  ),
  M(
    'AP-M2',
    'Precio por margen sin IVA ni IT',
    `${SALES}/domain/margin.ts`,
    'const left = new MoneyDecimal(1).minus(chargeRate(taxes)).minus(margin);',
    'const left = new MoneyDecimal(1).minus(margin);',
    ['setup-pricing'],
  ),
  M(
    'AP-M3',
    'Precio por margen como recargo sobre el costo (costo × (1 + margen))',
    `${SALES}/domain/margin.ts`,
    'return cost.div(left).toDecimalPlaces(4, MoneyDecimal.ROUND_UP);',
    'return cost.mul(margin.plus(1)).toDecimalPlaces(4, MoneyDecimal.ROUND_UP);',
    ['setup-pricing'],
  ),
  M(
    'AP-M4',
    'Un margen imposible no se rechaza',
    `${SALES}/domain/margin.ts`,
    'if (!left.gt(0)) {',
    'if (false) {',
    ['setup-pricing'],
  ),
  M(
    'AP-M5',
    'El costo unitario del alta ignora la aduana',
    `${CATALOG}/setup-cost.ts`,
    '[input.freight, input.customs, input.other]',
    '[input.freight, input.other]',
    ['setup-pricing'],
  ),
  M(
    'AP-M6',
    'El prorrateo se suma entero al costo unitario, sin dividir por la cantidad',
    `${CATALOG}/setup-cost.ts`,
    'const [unitCost] = realUnitCosts([line], [allocated!]);',
    'const [unitCost] = [formatDecimal(new MoneyDecimal(input.purchaseCost).plus(allocated!).toFixed(), UNIT_COST_DECIMALS)];',
    ['setup-pricing'],
  ),
  M(
    'AP-M7',
    'El alta guiada acepta un precio bajo el margen mínimo',
    `${CATALOG}/guided-setup.service.ts`,
    'if (quote.belowMinimum && quote.minMargin && quote.level) {',
    'if (false) {',
    ['int-guided'],
  ),
  M(
    'AP-M8',
    'El alta guiada acepta una zona que no está en la lista',
    `${CATALOG}/guided-setup.service.ts`,
    'await this.requireZone(actor.organizationId, input.branchId, input.location);',
    '',
    ['int-guided'],
  ),
  M(
    'AP-M9',
    'El kardex del alta guiada guarda el costo de compra, sin el prorrateo',
    `${CATALOG}/guided-setup.service.ts`,
    'unitCost: quote.cost.unitCost,',
    'unitCost: quote.cost.purchaseCost,',
    ['int-guided'],
  ),
];

const reportDir = mkdtempSync(join(tmpdir(), 'mutaciones-'));
const reportFile = join(reportDir, 'vitest.json');

function sh(cwd, cmd, args) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: true, maxBuffer: 256 * 1024 * 1024 });
}

function rebuildShared() {
  const r = sh(ROOT, 'pnpm', ['--filter', '@sisrep/shared', 'build']);
  if (r.status !== 0) throw new Error(`No compiló packages/shared:\n${r.stdout}\n${r.stderr}`);
}

function runSuite(name) {
  const suite = SUITES[name];
  rmSync(reportFile, { force: true });
  const result = sh(suite.cwd, 'npx', [
    ...suite.args,
    // Docker puede tardar en levantar PostgreSQL: el arranque no debe confundirse con una mutación.
    ...(suite.integration ? ['--hookTimeout=700000', '--testTimeout=180000'] : []),
    '--reporter=json',
    `--outputFile="${reportFile}"`,
  ]);
  let failed;
  try {
    const report = JSON.parse(readFileSync(reportFile, 'utf8'));
    failed = report.testResults.flatMap((file) => {
      const base = file.name.split(/[\\/]/).pop();
      const tests = file.assertionResults
        .filter((t) => t.status === 'failed')
        .map((t) => `${base} > ${t.fullName}`);
      return tests.length === 0 && file.status === 'failed' ? [`${base}: NO CARGÓ`] : tests;
    });
  } catch {
    failed = [`(sin informe; código ${result.status})`];
  }
  return { status: result.status, failed };
}

let selection;
try {
  selection = parseSelection(process.argv.slice(2), MUTATIONS, SUITES);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
if (selection.list) {
  // Para la matriz del job nocturno (PD-22): sin correr nada.
  console.log(JSON.stringify(selection.list));
  process.exit(0);
}
const { chosen } = selection;
// Sin Docker, las mutaciones que se juzgan con suites de Testcontainers no se aplican: sus tests se
// omitirían y la mutación "sobreviviría" sin que nada la haya juzgado. Quedan como OMITIDA.
const { dockerForTests } = await import('../../../packages/db/src/testing/docker-status.ts');
const docker = dockerForTests();
const needsDocker = (m) => m.suites.some((s) => SUITES[s].integration);
const omitted = docker.available ? [] : chosen.filter(needsDocker);
const selected = chosen.filter((m) => !omitted.includes(m));
if (omitted.length > 0) {
  console.error(
    `Sin Docker (${docker.reason}): se omiten ${omitted.length} mutaciones de integración. Corren con SISREP_DOCKER=on o en el CI.`,
  );
}

// Línea de base: con el código intacto, cada suite que se va a usar pasa.
for (const name of new Set(selected.flatMap((m) => m.suites))) {
  if (SUITES[name].rebuildShared) rebuildShared();
  const { status, failed } = runSuite(name);
  if (status !== 0) {
    console.error(`La suite ${name} falla sin mutaciones:`, failed);
    process.exit(2);
  }
}

const rows = omitted.map((m) => ({ ...m, outcome: 'OMITIDA (sin Docker)', failed: [] }));
for (const mutation of selected) {
  if (!mutation.file) {
    rows.push({ ...mutation, outcome: mutation.expect, failed: [] });
    continue;
  }
  const path = resolve(ROOT, mutation.file);
  const original = readFileSync(path, 'utf8');
  const froms = [mutation.from].flat();
  const tos = [mutation.to].flat();
  const counts = froms.map((from) => original.split(from).length - 1);
  if (counts.some((c) => c !== 1)) {
    rows.push({
      ...mutation,
      outcome: `NO APLICADA (${counts.join('/')} coincidencias)`,
      failed: [],
    });
    continue;
  }
  const rebuild = mutation.suites.some((s) => SUITES[s].rebuildShared);
  writeFileSync(
    path,
    froms.reduce((text, from, i) => text.replace(from, tos[i]), original),
  );
  try {
    if (rebuild) rebuildShared();
    const failed = [];
    let anyFailed = false;
    for (const suite of mutation.suites) {
      const r = runSuite(suite);
      if (r.status !== 0) anyFailed = true;
      failed.push(...r.failed);
    }
    const loadError = failed.some((f) => f.includes('NO CARGÓ') || f.startsWith('(sin informe'));
    rows.push({
      ...mutation,
      outcome: !anyFailed ? 'SOBREVIVE' : loadError ? 'ERROR DE CARGA' : 'MUERTA',
      failed,
    });
  } finally {
    writeFileSync(path, original);
    if (rebuild) rebuildShared();
  }
  console.error(`${mutation.id}: ${rows.at(-1).outcome}`);
}

console.log(
  '| ID | Regla mutada | Esperado | Resultado | Tests que fallan | Primer test que falla |',
);
console.log('|---|---|---|---|---|---|');
for (const row of rows) {
  console.log(
    `| ${row.id} | ${row.rule} | ${row.expect} | ${row.outcome} | ${row.failed.length} | ${(row.failed[0] ?? '—').replaceAll('|', '\\|')} |`,
  );
}
// Inesperada: una mutación que debía morir y no murió, o una que no se pudo aplicar o cargar. Las
// marcadas "SOBREVIVE POR DISEÑO" esperan sobrevivir; si mueren, mejor (se informa, no falla).
// "RETIRADA" y "VER NOTA" no se juzgan.
const expected = (r) =>
  r.outcome === 'MUERTA' ||
  r.outcome === r.expect ||
  r.outcome === 'OMITIDA (sin Docker)' ||
  r.expect === 'VER NOTA' ||
  (r.expect === 'SOBREVIVE POR DISEÑO' && r.outcome === 'SOBREVIVE');
const unexpected = rows.filter((r) => !expected(r));
for (const r of unexpected) console.error(`Inesperada: ${r.id} (${r.expect} → ${r.outcome})`);
console.log(`\n${rows.filter((r) => r.outcome === 'MUERTA').length} muertas de ${rows.length}.`);
rmSync(reportDir, { recursive: true, force: true });
process.exit(unexpected.length === 0 ? 0 : 1);
