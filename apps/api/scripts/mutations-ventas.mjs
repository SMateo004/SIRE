// Mutaciones por regla del módulo de ventas (docs/informes/ventas.md). Cada mutación cambia una
// regla en el código, corre los tests de ventas y exige que al menos uno falle. El archivo se
// restaura siempre, también si el proceso se corta con un error.
//
//   node scripts/mutations-ventas.mjs            (desde apps/api)
//
// Sale con código 1 si alguna mutación sobrevive (ningún test falla).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SALES = 'src/modules/sales/internal';

const MUTATIONS = [
  {
    id: 'M1',
    rule: 'Invertir la comparación de margen',
    file: `${SALES}/domain/sale.ts`,
    from: 'belowMinimum: margin.lt(money(minimum.minMargin)),',
    to: 'belowMinimum: margin.gt(money(minimum.minMargin)),',
  },
  {
    id: 'M2',
    rule: 'Frontera: la venta justo en el mínimo cuenta como bajo el mínimo',
    file: `${SALES}/domain/sale.ts`,
    from: 'belowMinimum: margin.lt(money(minimum.minMargin)),',
    to: 'belowMinimum: margin.lte(money(minimum.minMargin)),',
  },
  {
    id: 'M3',
    rule: 'Ignorar el interruptor: siempre apagado',
    file: `${SALES}/domain/sale.ts`,
    from: 'if (!belowMinimum || !input.settings.belowMarginRequiresAuthorization) return null;',
    to: 'if (!belowMinimum || true) return null;',
  },
  {
    id: 'M4',
    rule: 'Ignorar el interruptor: siempre encendido',
    file: `${SALES}/domain/sale.ts`,
    from: 'if (!belowMinimum || !input.settings.belowMarginRequiresAuthorization) return null;',
    to: 'if (!belowMinimum) return null;',
  },
  {
    id: 'M5',
    rule: 'Permitir la doble anulación',
    file: `${SALES}/domain/void-return.ts`,
    from: "if (sale.status === 'VOIDED') {\n    throw new SaleRuleError('SALE_ALREADY_VOIDED'",
    to: "if (false) {\n    throw new SaleRuleError('SALE_ALREADY_VOIDED'",
  },
  {
    id: 'M6',
    rule: 'No congelar el costo: leer el costo vigente al consultar la venta',
    file: `${SALES}/sales.service.ts`,
    from: 'return { sale, returns: await ports.sales.returnsOf(actor.organizationId, id) };',
    to: `const current = await ports.inventory.stockForSale(actor.organizationId, sale.branchId, sale.lines.map((l) => l.productId));
      const lines = sale.lines.map((l) => ({ ...l, unitCost: current.find((s) => s.productId === l.productId)?.unitCost ?? l.unitCost }));
      return { sale: { ...sale, lines }, returns: await ports.sales.returnsOf(actor.organizationId, id) };`,
  },
  {
    id: 'M7',
    rule: 'Devolver a otra ubicación: la de la venta en vez de la indicada',
    file: `${SALES}/domain/void-return.ts`,
    from: "locationId: request.locationId,\n      quantity,\n      unitCost: item.unitCost,\n      type: 'SALE_RETURN' as const,",
    to: "locationId: item.locationId,\n      quantity,\n      unitCost: item.unitCost,\n      type: 'SALE_RETURN' as const,",
  },
  {
    id: 'M8',
    rule: 'Devolución sin comprobar que la ubicación sea la del producto en esa sucursal',
    file: `${SALES}/sales.service.ts`,
    from: 'if (location !== input.locationId) {',
    to: 'if (location === null && location !== input.locationId) {',
  },
  {
    id: 'M9',
    rule: 'Precedencia invertida: categoría antes que producto',
    file: `${SALES}/domain/margin.ts`,
    from: "const PRECEDENCE: readonly MarginLevel[] = ['PRODUCT', 'CATEGORY', 'GLOBAL'];",
    to: "const PRECEDENCE: readonly MarginLevel[] = ['CATEGORY', 'PRODUCT', 'GLOBAL'];",
  },
  {
    id: 'M10',
    rule: 'Olvidar el IT en el margen',
    file: `${SALES}/domain/margin.ts`,
    from: 'const charges = net.mul(money(taxes.iva)).plus(net.mul(money(taxes.it)));',
    to: 'const charges = net.mul(money(taxes.iva));',
  },
  {
    id: 'M11',
    rule: 'Descuento sin el permiso venta.descuento',
    file: `${SALES}/domain/sale.ts`,
    from: 'if (discount.gt(0) && !input.canDiscount) {',
    to: 'if (discount.gt(0) && false) {',
  },
  {
    id: 'M12',
    rule: 'Anular fuera de la jornada',
    file: `${SALES}/domain/void-return.ts`,
    from: 'if (localDay.format(sale.createdAt) !== localDay.format(request.now)) {',
    to: 'if (false) {',
  },
  {
    id: 'M13',
    rule: 'Devolver más de lo vendido menos lo ya devuelto',
    file: `${SALES}/domain/void-return.ts`,
    from: 'if (already + line.quantity > item.quantity) {',
    to: 'if (line.quantity > item.quantity) {',
  },
  {
    id: 'M14',
    rule: 'El empleado ve el costo: quitar la regla de producto.ver_costo al crear',
    file: `${SALES}/sales.controller.ts`,
    from: "  @RequirePermission('venta.crear')\n  @SensitiveFields('producto.ver_costo', COST_FIELDS)\n  @SensitiveFields('margen.ver', MARGIN_FIELDS)\n  @ApiDoc({\n    summary: 'Registra y cobra",
    to: "  @RequirePermission('venta.crear')\n  @SensitiveFields('margen.ver', MARGIN_FIELDS)\n  @ApiDoc({\n    summary: 'Registra y cobra",
  },
  {
    id: 'M15',
    rule: 'Anular con venta.crear en lugar de venta.anular',
    file: `${SALES}/sales.controller.ts`,
    from: "@RequirePermission('venta.anular')",
    to: "@RequirePermission('venta.crear')",
  },
  {
    id: 'M16',
    rule: 'Imprimir el nombre del producto sin escapar',
    file: `${SALES}/domain/print.ts`,
    from: '<td>${escapeHtml(line.name)}</td>',
    to: '<td>${line.name}</td>',
  },
  {
    id: 'M17',
    rule: 'Movimiento de venta con signo positivo (no descuenta stock)',
    file: `${SALES}/domain/sale.ts`,
    from: 'quantity: -l.quantity,',
    to: 'quantity: l.quantity,',
  },
];

// El informe JSON va a un archivo temporal, fuera del repositorio.
const reportDir = mkdtempSync(join(tmpdir(), 'mutaciones-ventas-'));
const reportFile = join(reportDir, 'vitest.json');

function runTests() {
  rmSync(reportFile, { force: true });
  const result = spawnSync(
    'npx',
    ['vitest', 'run', 'src/modules/sales', '--reporter=json', `--outputFile="${reportFile}"`],
    { encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 },
  );
  let failed;
  try {
    const report = JSON.parse(readFileSync(reportFile, 'utf8'));
    failed = report.testResults.flatMap((file) => {
      const name = file.name.split(/[\\/]/).pop();
      const tests = file.assertionResults
        .filter((t) => t.status === 'failed')
        .map((t) => `${name} > ${t.fullName}`);
      // Un archivo que no carga (error de sintaxis o de importación) no cuenta como test que falla.
      return tests.length === 0 && file.status === 'failed' ? [`${name}: NO CARGÓ`] : tests;
    });
  } catch {
    failed = [`(sin informe; código ${result.status})`];
  }
  return { status: result.status, failed };
}

const baseline = runTests();
if (baseline.status !== 0) {
  console.error('Los tests fallan sin mutaciones: corríjalos antes.', baseline.failed);
  process.exit(2);
}

const rows = [];
for (const mutation of MUTATIONS) {
  const original = readFileSync(mutation.file, 'utf8');
  const count = original.split(mutation.from).length - 1;
  if (count !== 1) {
    rows.push({ ...mutation, outcome: `NO APLICADA (${count} coincidencias)`, failed: [] });
    continue;
  }
  writeFileSync(mutation.file, original.replace(mutation.from, mutation.to));
  try {
    const { status, failed } = runTests();
    const loadError = failed.some((f) => f.includes('NO CARGÓ') || f.startsWith('(sin informe'));
    rows.push({
      ...mutation,
      outcome: status === 0 ? 'SOBREVIVE' : loadError ? 'ERROR DE CARGA' : 'MUERTA',
      failed,
    });
  } finally {
    writeFileSync(mutation.file, original);
  }
}

console.log('| ID | Regla mutada | Resultado | Tests que fallan | Primer test que falla |');
console.log('|---|---|---|---|---|');
for (const row of rows) {
  console.log(
    `| ${row.id} | ${row.rule} | ${row.outcome} | ${row.failed.length} | ${(row.failed[0] ?? '—').replaceAll('|', '\\|')} |`,
  );
}
const survivors = rows.filter((r) => r.outcome !== 'MUERTA');
console.log(`\n${rows.length - survivors.length} de ${rows.length} mutaciones muertas.`);
rmSync(reportDir, { recursive: true, force: true });
process.exit(survivors.length === 0 ? 0 : 1);
