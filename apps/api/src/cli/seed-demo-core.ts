import {
  type Database,
  priceHistory,
  product,
  productCompatibility,
  productEquivalence,
  vehicle,
} from '@sisrep/db';
import { and, eq, inArray } from 'drizzle-orm';
import { AuditService } from '../infra/audit/index.js';
import { PasswordHasher } from '../infra/crypto/index.js';
import { requestContext } from '../infra/http/index.js';
import { CatalogSettingsService, ProductsService } from '../modules/catalog/index.js';
import { StockService } from '../modules/inventory/index.js';
import { PricingService } from '../modules/pricing/index.js';
import { SettingsService } from '../modules/settings/index.js';
import {
  DEV_SEED,
  type SeedDefinition,
  type SeedDevOptions,
  type SeedDevResult,
  seedOrganization,
} from './seed-dev.js';

// Seed de demostración para mostrarle el piloto al dueño (docs/demo-dueno.md).
// - Una sola sucursal, la central, con un admin y un vendedor de contraseña temporal.
// - 40 repuestos con códigos interno, OEM y de proveedor, precio aprobado y stock inicial con ubicación.
// - Equivalencias, margen mínimo global y por categoría, e impuestos (IVA 13 % e IT 3 %, D-04).
// Todo pasa por los servicios de la API, con auditoría, salvo las equivalencias: no tienen API todavía.
// Es idempotente: crea lo que falta y no toca lo que ya existe, aunque se haya cambiado en la demo.

const ids = (n: number) => `019a2b00-0000-7000-8000-0000000d${String(n).padStart(4, '0')}`;

const ROLE_IDS = new Map<string, string>(
  DEV_SEED.roles.map((r, i) => [r.id, ids(200 + i)] as const),
);

export const DEMO_SEED: SeedDefinition = {
  organization: { id: ids(1), name: 'Repuestos Demo (piloto)', slug: 'demo-piloto' },
  // La segunda sucursal existe para mostrar las transferencias (OLEADA 2, paso 10 del guion): sin
  // stock ni usuarios propios. El admin es de organización y opera las dos.
  branches: [
    { id: ids(101), code: 'CEN', name: 'Casa central', isCentral: true },
    { id: ids(102), code: 'NOR', name: 'Sucursal Norte', isCentral: false },
  ],
  roles: DEV_SEED.roles.map((r) => ({ ...r, id: ROLE_IDS.get(r.id)! })),
  users: [
    {
      id: ids(301),
      username: 'admin',
      fullName: 'Administrador de la demo',
      roleId: ROLE_IDS.get(DEV_SEED.users[0].roleId)!,
      branches: [],
    },
    {
      id: ids(302),
      username: 'vendedor',
      fullName: 'Vendedor de la demo',
      roleId: ROLE_IDS.get(DEV_SEED.users[1].roleId)!,
      branches: ['CEN'],
    },
  ],
  settings: DEV_SEED.settings,
  userStatus: 'PENDING_PASSWORD_CHANGE',
};

const CENTRAL = DEMO_SEED.branches[0]!.id;
const ADMIN = DEMO_SEED.users[0]!.id;
const ORG = DEMO_SEED.organization.id;

/** Márgenes mínimos (tasa): el global y los de categoría que difieren de él. */
export const DEMO_MARGINS = {
  global: '0.2000',
  categories: { 'Pastillas de freno': '0.2500', Amortiguadores: '0.1800' },
} as const;

/** D-04: IVA 13 % e IT 3 %. La fórmula del margen sigue pendiente de confirmar con el contador. */
export const DEMO_TAXES = { iva: '0.1300', it: '0.0300' } as const;

// sku, nombre, marca, categoría, OEM, código de proveedor, costo (Bs), cantidad, ubicación.
type Row = readonly [string, string, string, string, string, string, string, number, string];

// Los códigos OEM tienen el formato del fabricante pero son de demostración: verificar antes de usar.
// prettier-ignore
export const DEMO_PRODUCTS: readonly Row[] = [
  ['FIL-001', 'Filtro de aceite Corolla/Yaris 1.3-1.8', 'Toyota', 'Filtros', '90915-YZZE1', 'SAK-C1139', '38.00', 24, 'A-01-1'],
  ['FIL-002', 'Filtro de aceite Corolla/Yaris (alternativo)', 'Bosch', 'Filtros', '90915-YZZE1', 'BOS-0986AF0251', '29.50', 0, 'A-01-1'],
  ['FIL-003', 'Filtro de aceite Corolla/Yaris (alternativo)', 'Mann-Filter', 'Filtros', '90915-YZZE1', 'MAN-W68/3', '31.00', 18, 'A-01-1'],
  ['FIL-004', 'Filtro de aceite Hilux/Fortuner 2.5-3.0 diésel', 'Toyota', 'Filtros', '90915-YZZD2', 'SAK-C1135', '45.00', 15, 'A-01-2'],
  ['FIL-005', 'Filtro de aceite Nissan Frontier/Sentra', 'Bosch', 'Filtros', '15208-65F0E', 'BOS-0986AF0045', '34.00', 20, 'A-01-2'],
  ['FIL-006', 'Filtro de aire Corolla 2008-2018', 'Toyota', 'Filtros', '17801-0T020', 'SAK-A1181', '72.00', 10, 'A-02-1'],
  ['FIL-007', 'Filtro de aire Corolla 2008-2018 (alternativo)', 'Mann-Filter', 'Filtros', '17801-0T020', 'MAN-C26003', '58.00', 8, 'A-02-1'],
  ['FIL-008', 'Filtro de aire Hilux 2005-2015', 'Bosch', 'Filtros', '17801-0C010', 'BOS-F026400163', '88.00', 6, 'A-02-2'],
  ['FIL-009', 'Filtro de combustible Hilux diésel', 'Denso', 'Filtros', '23390-0L041', 'DEN-DDFF16410', '95.00', 9, 'A-03-1'],
  ['FIL-010', 'Filtro de combustible Sentra/Tiida', 'Bosch', 'Filtros', '16400-ED000', 'BOS-0450905902', '64.00', 7, 'A-03-1'],
  ['FIL-011', 'Filtro de habitáculo Corolla/RAV4', 'Denso', 'Filtros', '87139-02090', 'DEN-DCF365K', '48.00', 12, 'A-03-2'],
  ['FIL-012', 'Filtro de habitáculo Corolla/RAV4 carbón activado', 'Bosch', 'Filtros', '87139-02090', 'BOS-1987432097', '61.00', 5, 'A-03-2'],
  ['FRE-001', 'Pastillas de freno delanteras Corolla 2008-2018', 'Toyota', 'Pastillas de freno', '04465-02220', 'TOY-PF0222', '185.00', 8, 'B-01-1'],
  ['FRE-002', 'Pastillas de freno delanteras Corolla (cerámicas)', 'Brembo', 'Pastillas de freno', '04465-02220', 'BRE-P83065', '210.00', 6, 'B-01-1'],
  ['FRE-003', 'Pastillas de freno delanteras Hilux 2005-2015', 'Toyota', 'Pastillas de freno', '04465-0K240', 'TOY-PF0K24', '240.00', 0, 'B-01-2'],
  ['FRE-004', 'Pastillas de freno delanteras Hilux (alternativas)', 'Bosch', 'Pastillas de freno', '04465-0K240', 'BOS-0986AB1427', '198.00', 10, 'B-01-2'],
  ['FRE-005', 'Pastillas de freno traseras Corolla', 'Bosch', 'Pastillas de freno', '04466-02200', 'BOS-0986AB2384', '150.00', 7, 'B-01-3'],
  ['FRE-006', 'Pastillas de freno delanteras Sentra/Tiida', 'Brembo', 'Pastillas de freno', '41060-ED500', 'BRE-P56060', '175.00', 5, 'B-01-3'],
  ['FRE-007', 'Pastillas de freno delanteras Suzuki Swift', 'Bosch', 'Pastillas de freno', '55810-63J00', 'BOS-0986AB2257', '138.00', 9, 'B-02-1'],
  ['FRE-008', 'Pastillas de freno delanteras RAV4 2013-2018', 'Toyota', 'Pastillas de freno', '04465-42180', 'TOY-PF4218', '260.00', 4, 'B-02-1'],
  ['BUJ-001', 'Bujía de iridio Corolla/Yaris', 'Denso', 'Bujías', '90919-01253', 'DEN-SK20R11', '62.00', 40, 'C-01-1'],
  ['BUJ-002', 'Bujía de iridio Corolla/Yaris (alternativa)', 'NGK', 'Bujías', '90919-01253', 'NGK-IFR6A11', '58.00', 0, 'C-01-1'],
  ['BUJ-003', 'Bujía de cobre Hilux 2.7 nafta', 'NGK', 'Bujías', '90919-01164', 'NGK-BKR5EYA', '22.00', 48, 'C-01-2'],
  ['BUJ-004', 'Bujía de iridio Sentra/Versa', 'NGK', 'Bujías', '22401-ED815', 'NGK-LZKAR6AP11', '70.00', 24, 'C-01-2'],
  ['BUJ-005', 'Bujía de platino Suzuki Swift', 'Denso', 'Bujías', '09482-00599', 'DEN-K20PR-U11', '35.00', 30, 'C-01-3'],
  ['BUJ-006', 'Bujía de iridio RAV4 2.5', 'Denso', 'Bujías', '90919-01275', 'DEN-FK20HR11', '84.00', 16, 'C-01-3'],
  ['BUJ-007', 'Bujía de iridio RAV4 2.5 (alternativa)', 'NGK', 'Bujías', '90919-01275', 'NGK-ILKAR7B11', '79.00', 12, 'C-01-3'],
  ['COR-001', 'Correa de distribución Corolla 1.6', 'Gates', 'Correas', '13568-19046', 'GAT-T257', '210.00', 5, 'D-01-1'],
  ['COR-002', 'Correa de accesorios Corolla 1.8 (6PK1890)', 'Gates', 'Correas', '90916-02500', 'GAT-6PK1890', '95.00', 8, 'D-01-2'],
  ['COR-003', 'Correa de accesorios Corolla 1.8 (alternativa)', 'Bosch', 'Correas', '90916-02500', 'BOS-1987947945', '88.00', 4, 'D-01-2'],
  ['COR-004', 'Correa de distribución Hilux 2.5 diésel', 'Gates', 'Correas', '13568-09130', 'GAT-T298', '320.00', 3, 'D-01-3'],
  ['COR-005', 'Correa de accesorios Hilux 3.0 diésel', 'Gates', 'Correas', '90916-02585', 'GAT-7PK1520', '118.00', 6, 'D-01-3'],
  ['COR-006', 'Kit de distribución Sentra 1.6', 'Gates', 'Correas', '13028-4M500', 'GAT-K015569XS', '540.00', 2, 'D-02-1'],
  ['COR-007', 'Tensor de correa de accesorios Corolla', 'Gates', 'Correas', '16620-0T011', 'GAT-T38429', '265.00', 3, 'D-02-1'],
  ['AMO-001', 'Amortiguador delantero derecho Corolla 2008-2013', 'KYB', 'Amortiguadores', '48510-02790', 'KYB-339037', '420.00', 4, 'E-01-1'],
  ['AMO-002', 'Amortiguador delantero derecho Corolla (alternativo)', 'Monroe', 'Amortiguadores', '48510-02790', 'MON-72430', '395.00', 0, 'E-01-1'],
  ['AMO-003', 'Amortiguador delantero izquierdo Corolla 2008-2013', 'KYB', 'Amortiguadores', '48520-02700', 'KYB-339038', '420.00', 4, 'E-01-2'],
  ['AMO-004', 'Amortiguador trasero Hilux 2005-2015', 'Monroe', 'Amortiguadores', '48531-09K30', 'MON-37115', '310.00', 6, 'E-01-3'],
  ['AMO-005', 'Amortiguador trasero Hilux (alternativo)', 'KYB', 'Amortiguadores', '48531-09K30', 'KYB-344453', '335.00', 4, 'E-01-3'],
  ['AMO-006', 'Amortiguador delantero Suzuki Swift', 'Monroe', 'Amortiguadores', '41602-63J00', 'MON-G16478', '285.00', 4, 'E-02-1'],
];

type Pair = readonly [string, string, 'IDENTICAL' | 'ALTERNATIVE'];

// Pares de equivalentes. IDENTICAL: el mismo repuesto; ALTERNATIVE: sirve en su lugar.
export const DEMO_EQUIVALENCES: readonly Pair[] = [
  ['FIL-001', 'FIL-002', 'IDENTICAL'],
  ['FIL-001', 'FIL-003', 'IDENTICAL'],
  ['FIL-002', 'FIL-003', 'IDENTICAL'],
  ['FIL-006', 'FIL-007', 'IDENTICAL'],
  ['FIL-011', 'FIL-012', 'ALTERNATIVE'],
  ['FRE-001', 'FRE-002', 'ALTERNATIVE'],
  ['FRE-003', 'FRE-004', 'IDENTICAL'],
  ['BUJ-001', 'BUJ-002', 'IDENTICAL'],
  ['BUJ-006', 'BUJ-007', 'IDENTICAL'],
  ['COR-002', 'COR-003', 'IDENTICAL'],
  ['AMO-001', 'AMO-002', 'IDENTICAL'],
  ['AMO-004', 'AMO-005', 'IDENTICAL'],
];

type Vehicle = readonly [make: string, model: string, yearFrom: number, yearTo: number];

// Vehículos de la demo (PD-14: el rango de años es la generación). Para buscar «corolla 2010».
const COROLLA_08 = ['Toyota', 'Corolla', 2008, 2013] as const satisfies Vehicle;
const COROLLA_14 = ['Toyota', 'Corolla', 2014, 2019] as const satisfies Vehicle;
const YARIS = ['Toyota', 'Yaris', 2006, 2013] as const satisfies Vehicle;
const HILUX_05 = ['Toyota', 'Hilux', 2005, 2015] as const satisfies Vehicle;
const HILUX_16 = ['Toyota', 'Hilux', 2016, 2024] as const satisfies Vehicle;
const RAV4 = ['Toyota', 'RAV4', 2013, 2018] as const satisfies Vehicle;
const SENTRA = ['Nissan', 'Sentra', 2013, 2019] as const satisfies Vehicle;
const SWIFT = ['Suzuki', 'Swift', 2011, 2017] as const satisfies Vehicle;

/** Vehículos compatibles de cada producto. Ilustrativos, como los códigos OEM (PD-11). */
export const DEMO_FITMENTS: readonly (readonly [sku: string, vehicles: readonly Vehicle[]])[] = [
  ['FIL-001', [COROLLA_08, YARIS]],
  ['FIL-002', [COROLLA_08, YARIS]],
  ['FIL-003', [COROLLA_08, YARIS]],
  ['FIL-004', [HILUX_05]],
  ['FIL-005', [SENTRA]],
  ['FIL-006', [COROLLA_08, COROLLA_14]],
  ['FIL-007', [COROLLA_08, COROLLA_14]],
  ['FIL-008', [HILUX_05]],
  ['FIL-009', [HILUX_05]],
  ['FIL-010', [SENTRA]],
  ['FIL-011', [COROLLA_14, RAV4]],
  ['FIL-012', [COROLLA_14, RAV4]],
  ['FRE-001', [COROLLA_08, COROLLA_14]],
  ['FRE-002', [COROLLA_08, COROLLA_14]],
  ['FRE-003', [HILUX_05]],
  ['FRE-004', [HILUX_05]],
  ['FRE-005', [COROLLA_08]],
  ['FRE-006', [SENTRA]],
  ['FRE-007', [SWIFT]],
  ['FRE-008', [RAV4]],
  ['BUJ-001', [COROLLA_08, YARIS]],
  ['BUJ-002', [COROLLA_08, YARIS]],
  ['BUJ-003', [HILUX_05]],
  ['BUJ-004', [SENTRA]],
  ['BUJ-005', [SWIFT]],
  ['BUJ-006', [RAV4]],
  ['BUJ-007', [RAV4]],
  ['COR-001', [COROLLA_08]],
  ['COR-002', [COROLLA_08]],
  ['COR-003', [COROLLA_08]],
  ['COR-004', [HILUX_05]],
  ['COR-005', [HILUX_16]],
  ['COR-006', [SENTRA]],
  ['COR-007', [COROLLA_08]],
  ['AMO-001', [COROLLA_08]],
  ['AMO-002', [COROLLA_08]],
  ['AMO-003', [COROLLA_08]],
  ['AMO-004', [HILUX_05]],
  ['AMO-005', [HILUX_05]],
  ['AMO-006', [SWIFT]],
];

const generationOf = (v: Vehicle) => `${v[2]}-${v[3]}`;

/** Margen con el que se fija el precio: el mínimo que le toca más 8 puntos, sin pasar por floats. */
export function demoPrice(cost: string, minMargin: string): string {
  const costCents = BigInt(cost.replace('.', ''));
  const target = BigInt(Math.round(Number(minMargin) * 100)) + 8n;
  // Lectura A de D-04: margen = 1 − cargas − costo/precio → precio = costo / (0,84 − margen).
  const denominator = 84n - target;
  const cents = (costCents * 100n + denominator - 1n) / denominator;
  const whole = (cents + 99n) / 100n;
  return `${whole}.00`;
}

const REASON = 'Carga del seed de demostración';

export interface SeedDemoResult extends SeedDevResult {
  createdProducts: number;
  pricedProducts: number;
  createdEquivalences: number;
  createdFitments: number;
}

export async function seedDemo(
  db: Database,
  options: SeedDevOptions,
  hasher = new PasswordHasher(),
): Promise<SeedDemoResult> {
  const base = await seedOrganization(db, DEMO_SEED, options, hasher);
  const audit = new AuditService();
  const products = new ProductsService(db, audit);
  const catalog = new CatalogSettingsService(db, audit);
  const pricing = new PricingService(db, audit);
  const settings = new SettingsService(db, audit);
  const stock = new StockService(db);
  const actor = { organizationId: ORG, canEditMargins: true };

  // La auditoría toma de aquí la organización y el actor: el admin de la demo, desde la consola.
  const context = {
    requestId: 'cli:seed-demo',
    ip: null,
    userAgent: null,
    organizationId: ORG,
    actorUserId: ADMIN,
  };
  return requestContext.run(context, async () => {
    // Impuestos y margen global: solo si nunca se fijaron (la demo puede haberlos cambiado).
    if ((await settings.taxes(ORG)).isDefault) {
      await settings.setTaxes(
        { organizationId: ORG, userId: ADMIN },
        { ...DEMO_TAXES, reason: REASON },
      );
    }
    const margins = await catalog.marginSettings(ORG);
    if (margins.globalMinMargin === null) await catalog.setGlobalMargin(actor, DEMO_MARGINS.global);
    // El interruptor de la alerta de margen queda como esté: la demo lo prende en Configuración.

    // Marcas y categorías por nombre: se crean las que faltan.
    const brandIds = new Map((await catalog.listBrands(ORG)).map((b) => [b.name, b.id] as const));
    for (const name of new Set(DEMO_PRODUCTS.map((p) => p[2]))) {
      if (!brandIds.has(name)) brandIds.set(name, (await catalog.createBrand(actor, name)).id);
    }
    const categories = new Map(
      (await catalog.listCategories(ORG)).map((c) => [c.name, c] as const),
    );
    for (const name of new Set(DEMO_PRODUCTS.map((p) => p[3]))) {
      if (!categories.has(name)) {
        const created = await catalog.createCategory(actor, { name });
        categories.set(name, created);
      }
    }
    const categoryMargins: Record<string, string> = DEMO_MARGINS.categories;
    for (const [name, margin] of Object.entries(categoryMargins)) {
      const found = categories.get(name)!;
      if (found.minMargin === null) await catalog.setCategoryMargin(actor, found.id, margin);
    }

    // Productos: el alta y su stock inicial van en una sola transacción; un producto que ya
    // existe (por SKU) no se toca.
    const existing = new Map(
      (
        await db
          .select({ id: product.id, sku: product.sku })
          .from(product)
          .where(
            and(
              eq(product.organizationId, ORG),
              inArray(
                product.sku,
                DEMO_PRODUCTS.map((p) => p[0]),
              ),
            ),
          )
      ).map((r) => [r.sku, r.id] as const),
    );
    let createdProducts = 0;
    for (const [
      sku,
      name,
      brandName,
      categoryName,
      oem,
      supplier,
      cost,
      quantity,
      location,
    ] of DEMO_PRODUCTS) {
      if (existing.has(sku)) continue;
      const id = await db.transaction(async (tx) => {
        const created = await products.createIn(tx, actor, {
          sku,
          name,
          brandId: brandIds.get(brandName)!,
          categoryId: categories.get(categoryName)!.id,
          codes: [
            { type: 'OEM', code: oem },
            { type: 'SUPPLIER', code: supplier },
          ],
          locations: [{ branchId: CENTRAL, location }],
        });
        if (quantity > 0) {
          await stock.recordInitialStock(tx, {
            organizationId: ORG,
            branchId: CENTRAL,
            userId: ADMIN,
            reason: REASON,
            referenceType: null,
            referenceId: null,
            items: [
              { productId: created.id, quantity: String(quantity), unitCost: cost, location },
            ],
          });
        }
        return created.id;
      });
      existing.set(sku, id);
      createdProducts++;
    }

    // Precio aprobado (F13) para los que no lo tienen, con el margen que les toca.
    const priced = new Set(
      (
        await db
          .selectDistinct({ productId: priceHistory.productId })
          .from(priceHistory)
          .where(eq(priceHistory.organizationId, ORG))
      ).map((r) => r.productId),
    );
    const globalMargin = (await catalog.marginSettings(ORG)).globalMinMargin ?? DEMO_MARGINS.global;
    const marginOf = (categoryName: string) =>
      categories.get(categoryName)!.minMargin ?? categoryMargins[categoryName] ?? globalMargin;
    let pricedProducts = 0;
    for (const [sku, , , categoryName, , , cost] of DEMO_PRODUCTS) {
      const productId = existing.get(sku)!;
      if (priced.has(productId)) continue;
      await pricing.setPrice({
        organizationId: ORG,
        userId: ADMIN,
        productId,
        price: demoPrice(cost, marginOf(categoryName)),
        reason: REASON,
      });
      pricedProducts++;
    }

    // Equivalencias: sin API todavía, van directo a la tabla (par ordenado, product_equivalence_order_check).
    const pairs = DEMO_EQUIVALENCES.map(([a, b, type]) => {
      const [x, y] = [existing.get(a)!, existing.get(b)!].sort();
      return { organizationId: ORG, productAId: x!, productBId: y!, type, notes: REASON };
    });
    const inserted = await db
      .insert(productEquivalence)
      .values(pairs)
      .onConflictDoNothing()
      .returning({ a: productEquivalence.productAId });

    // Vehículos y compatibilidades: sin API todavía, directo a las tablas, como las equivalencias.
    const vehicles = [
      ...new Map(DEMO_FITMENTS.flatMap(([, list]) => list).map((v) => [v.join('|'), v])).values(),
    ];
    await db
      .insert(vehicle)
      .values(
        vehicles.map((v) => ({
          organizationId: ORG,
          make: v[0],
          model: v[1],
          generation: generationOf(v),
          yearFrom: v[2],
          yearTo: v[3],
        })),
      )
      .onConflictDoNothing();
    const vehicleRows = await db
      .select({
        id: vehicle.id,
        make: vehicle.make,
        model: vehicle.model,
        generation: vehicle.generation,
      })
      .from(vehicle)
      .where(eq(vehicle.organizationId, ORG));
    const vehicleId = (v: Vehicle) =>
      vehicleRows.find(
        (r) => r.make === v[0] && r.model === v[1] && r.generation === generationOf(v),
      )!.id;
    const fitments = await db
      .insert(productCompatibility)
      .values(
        DEMO_FITMENTS.flatMap(([sku, list]) =>
          list.map((v) => ({
            organizationId: ORG,
            productId: existing.get(sku)!,
            vehicleId: vehicleId(v),
          })),
        ),
      )
      .onConflictDoNothing()
      .returning({ productId: productCompatibility.productId });

    return {
      ...base,
      createdProducts,
      pricedProducts,
      createdEquivalences: inserted.length,
      createdFitments: fitments.length,
    };
  });
}
