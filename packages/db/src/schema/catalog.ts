import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.js';
import { appUser } from './identity.js';
import { organization } from './tenancy.js';

// Catálogo (ADR-027; nombres físicos en docs/equivalencias-tablas.md).
// Cada tabla repite organization_id y las referencias entre tablas del catálogo son compuestas
// (organization_id, id): la base impide relacionar filas de organizaciones distintas.

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const productStatus = pgEnum('product_status', ['ACTIVE', 'DISCONTINUED']);
// ADR-017: un producto nace sin precio aprobado; aparece en la búsqueda pero no se puede vender.
export const productPriceStatus = pgEnum('product_price_status', ['PRICE_PENDING', 'SELLABLE']);
export const productCodeType = pgEnum('product_code_type', [
  'INTERNAL',
  'OEM',
  'SUPPLIER',
  'EAN',
  'OTHER',
]);
export const equivalenceType = pgEnum('equivalence_type', ['IDENTICAL', 'ALTERNATIVE']);
export const attributeDataType = pgEnum('attribute_data_type', [
  'TEXT',
  'NUMBER',
  'BOOLEAN',
  'LIST',
]);

// Conceptual: categoria. El árbol de dos niveles (CAT-03) lo valida el servicio.
export const category = pgTable(
  'category',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    parentId: uuid(),
    name: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('category_org_id_uq').on(t.organizationId, t.id),
    foreignKey({
      name: 'category_parent_fk',
      columns: [t.organizationId, t.parentId],
      foreignColumns: [t.organizationId, t.id],
    }),
    unique('category_org_parent_name_uq')
      .on(t.organizationId, t.parentId, t.name)
      .nullsNotDistinct(),
    // Sin distinguir mayúsculas (2026-11-19): "Filtros" y "FILTROS" en el mismo nivel son la misma.
    // Con la collation ICU raíz, no la de la base (H6, 0027).
    uniqueIndex('category_org_root_lower_name_uq')
      .on(t.organizationId, sql`lower(${t.name} collate "und-x-icu")`)
      .where(sql`${t.parentId} is null`),
    uniqueIndex('category_org_parent_lower_name_uq')
      .on(t.organizationId, t.parentId, sql`lower(${t.name} collate "und-x-icu")`)
      .where(sql`${t.parentId} is not null`),
    check('category_not_own_parent_check', sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
  ],
);

// Conceptual: marca (del repuesto, no del vehículo).
export const brand = pgTable(
  'brand',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    name: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('brand_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('brand_org_name_uq').on(t.organizationId, t.name),
    // Sin distinguir mayúsculas (2026-11-19): "Bosch" y "BOSCH" son la misma marca. Collation ICU
    // raíz, no la de la base (H6, 0027).
    uniqueIndex('brand_org_lower_name_uq').on(
      t.organizationId,
      sql`lower(${t.name} collate "und-x-icu")`,
    ),
  ],
);

// Conceptual: unidad. allows_fraction: ADR-004 (cantidades enteras si es false).
export const unit = pgTable(
  'unit',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    code: text().notNull(),
    name: text().notNull(),
    allowsFraction: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('unit_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('unit_org_code_uq').on(t.organizationId, t.code),
  ],
);

// Conceptual: producto. Nunca se borra (ADR-027 §1): DELETE y TRUNCATE los bloquea la migración 0013.
// El precio no vive aquí (ADR-027 §1, F13); solo su estado.
// Marca, categoría y unidad admiten nulo porque el importador solo exige nombre y un código.
export const product = pgTable(
  'product',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    // Vacío = lo genera el trigger product_assign_sku (ADR-027 §1, [SUPUESTO]). El INTERNAL de
    // product_code también lo crea la base: no hay que insertarlo aparte.
    sku: text().notNull().default(''),
    name: text().notNull(),
    brandId: uuid(),
    categoryId: uuid(),
    unitId: uuid(),
    status: productStatus().notNull().default('ACTIVE'),
    priceStatus: productPriceStatus().notNull().default('PRICE_PENDING'),
    // Valores validados en el servidor contra attribute_definition (ADR-027 §6).
    attributes: jsonb().notNull().default({}),
    // Derivadas del nombre: el buscador nunca las escribe.
    nameSearch: text()
      .notNull()
      .generatedAlwaysAs(sql`lower(immutable_unaccent(name))`),
    nameTsv: tsvector()
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector('spanish'::regconfig, immutable_unaccent(name))`),
    createdAt: createdAt(),
    // Quién dio de alta el producto (ficha y listados). Nulo en los productos anteriores a la
    // migración 0028 que no tienen evento product.created ni lote de importación.
    createdBy: uuid().references(() => appUser.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('product_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('product_org_sku_uq').on(t.organizationId, t.sku),
    foreignKey({
      name: 'product_brand_fk',
      columns: [t.organizationId, t.brandId],
      foreignColumns: [brand.organizationId, brand.id],
    }),
    foreignKey({
      name: 'product_category_fk',
      columns: [t.organizationId, t.categoryId],
      foreignColumns: [category.organizationId, category.id],
    }),
    foreignKey({
      name: 'product_unit_fk',
      columns: [t.organizationId, t.unitId],
      foreignColumns: [unit.organizationId, unit.id],
    }),
    check('product_attributes_object_check', sql`jsonb_typeof(${t.attributes}) = 'object'`),
    index('product_org_brand_idx').on(t.organizationId, t.brandId),
    index('product_org_category_idx').on(t.organizationId, t.categoryId),
    index('product_name_search_trgm_idx').using('gin', t.nameSearch.op('gin_trgm_ops')),
    index('product_name_tsv_idx').using('gin', t.nameTsv),
    // Lista de stock por producto: recorrido ordenado (nombre, id) con cursor, sin ordenar el catálogo.
    index('product_org_name_id_idx').on(t.organizationId, t.name, t.id),
    index('product_attributes_idx').using('gin', t.attributes.op('jsonb_path_ops')),
  ],
);

// Conceptual: producto_codigo. normalized_code lo calcula la base con normalize_code() (migración
// 0013), así que no puede desincronizarse del valor original.
// Un OEM o un código de proveedor se puede repetir entre productos; el INTERNAL y el EAN, no
// (ADR-027 §2, CAT-02). supplier_id llega con la tabla supplier (HITO 5).
export const productCode = pgTable(
  'product_code',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid().notNull(),
    type: productCodeType().notNull(),
    code: text().notNull(),
    normalizedCode: text()
      .notNull()
      .generatedAlwaysAs(sql`normalize_code(code)`),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'product_code_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    check('product_code_not_blank_check', sql`${t.normalizedCode} <> ''`),
    unique('product_code_product_type_code_uq').on(t.productId, t.type, t.normalizedCode),
    uniqueIndex('product_code_org_unique_types_uq')
      .on(t.organizationId, t.normalizedCode)
      .where(sql`${t.type} in ('INTERNAL', 'EAN')`),
    // text_pattern_ops: búsqueda exacta y por prefijo con cualquier collation.
    index('product_code_org_normalized_idx').on(
      t.organizationId,
      t.normalizedCode.op('text_pattern_ops'),
    ),
    index('product_code_product_idx').on(t.productId),
    // Búsqueda «contiene» de la lista de stock sobre los códigos normalizados.
    index('product_code_normalized_trgm_idx').using('gin', t.normalizedCode.op('gin_trgm_ops')),
  ],
);

// Conceptual: vehiculo. natural_key evita duplicados por marca + modelo + generación + motor, sin
// distinguir mayúsculas, tildes ni nulos (ADR-027 §3), y sirve para detectar el vehículo en la búsqueda.
export const vehicle = pgTable(
  'vehicle',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    make: text().notNull(),
    model: text().notNull(),
    generation: text(),
    yearFrom: smallint().notNull(),
    yearTo: smallint().notNull(),
    engine: text(),
    fuel: text(),
    naturalKey: text()
      .notNull()
      .generatedAlwaysAs(
        sql`lower(immutable_unaccent(make || '|' || model || '|' || coalesce(generation, '') || '|' || coalesce(engine, '')))`,
      ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('vehicle_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('vehicle_org_natural_key_uq').on(t.organizationId, t.naturalKey),
    check(
      'vehicle_years_check',
      sql`${t.yearFrom} between 1900 and 2100 and ${t.yearTo} between ${t.yearFrom} and 2100`,
    ),
  ],
);

// Conceptual: producto_compatibilidad.
export const productCompatibility = pgTable(
  'product_compatibility',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productId: uuid().notNull(),
    vehicleId: uuid().notNull(),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.vehicleId] }),
    foreignKey({
      name: 'product_compatibility_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'product_compatibility_vehicle_fk',
      columns: [t.organizationId, t.vehicleId],
      foreignColumns: [vehicle.organizationId, vehicle.id],
    }),
    index('product_compatibility_vehicle_idx').on(t.organizationId, t.vehicleId, t.productId),
  ],
);

// Conceptual: producto_equivalencia. Una fila por par con product_a_id < product_b_id; se lee en los
// dos sentidos con la vista product_equivalence_view (migración 0013). No se infiere transitividad.
export const productEquivalence = pgTable(
  'product_equivalence',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    productAId: uuid().notNull(),
    productBId: uuid().notNull(),
    type: equivalenceType().notNull(),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.productAId, t.productBId] }),
    foreignKey({
      name: 'product_equivalence_a_fk',
      columns: [t.organizationId, t.productAId],
      foreignColumns: [product.organizationId, product.id],
    }),
    foreignKey({
      name: 'product_equivalence_b_fk',
      columns: [t.organizationId, t.productBId],
      foreignColumns: [product.organizationId, product.id],
    }),
    check('product_equivalence_order_check', sql`${t.productAId} < ${t.productBId}`),
    index('product_equivalence_b_idx').on(t.productBId),
  ],
);

// Conceptual: atributo_definicion. La clave es la de product.attributes. Sin filas en
// attribute_definition_category, el atributo no aplica a ninguna categoría en particular: lo decide
// el servicio. Cambiar la clave o el tipo con valores existentes lo rechaza un trigger (0013).
export const attributeDefinition = pgTable(
  'attribute_definition',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    key: text().notNull(),
    label: text().notNull(),
    dataType: attributeDataType().notNull(),
    unitLabel: text(),
    // Valores permitidos: solo en LIST, y obligatorios en LIST.
    options: jsonb(),
    required: boolean().notNull().default(false),
    filterable: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('attribute_definition_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('attribute_definition_org_key_uq').on(t.organizationId, t.key),
    check('attribute_definition_key_check', sql`${t.key} ~ '^[a-z][a-z0-9_]{0,62}$'`),
    check(
      'attribute_definition_options_check',
      sql`(${t.dataType} = 'LIST') = (${t.options} is not null) and (${t.options} is null or jsonb_typeof(${t.options}) = 'array')`,
    ),
  ],
);

export const attributeDefinitionCategory = pgTable(
  'attribute_definition_category',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    attributeDefinitionId: uuid().notNull(),
    categoryId: uuid().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.attributeDefinitionId, t.categoryId] }),
    foreignKey({
      name: 'attribute_definition_category_attribute_fk',
      columns: [t.organizationId, t.attributeDefinitionId],
      foreignColumns: [attributeDefinition.organizationId, attributeDefinition.id],
    }),
    foreignKey({
      name: 'attribute_definition_category_category_fk',
      columns: [t.organizationId, t.categoryId],
      foreignColumns: [category.organizationId, category.id],
    }),
    index('attribute_definition_category_category_idx').on(t.categoryId),
  ],
);
