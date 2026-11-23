import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { product } from './catalog.js';
import { createdAt, id } from './columns.js';
import { appUser } from './identity.js';
import { branch, organization } from './tenancy.js';

// Importador de productos (docs/plan-importador.md, IMP-02). El lote guarda las filas normalizadas y
// sus incidencias; se valida en seco y después se aplica en una transacción. Nombres conceptuales:
// lote_importacion, fila_lote, incidencia_fila (docs/equivalencias-tablas.md).

export const importBatchStatus = pgEnum('import_batch_status', [
  'VALIDATED',
  'WITH_ERRORS',
  'APPLIED',
  'REVERTED',
]);

export const importBatch = pgTable(
  'import_batch',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    // Sucursal del stock inicial (Q-1: la define la configuración, no una columna de la plantilla).
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    fileName: text().notNull(),
    // SHA-256 del archivo: el mismo archivo no entra dos veces en la organización.
    fileHash: text().notNull(),
    format: text().notNull(),
    status: importBatchStatus().notNull(),
    rowCount: integer().notNull(),
    errorCount: integer().notNull(),
    warningCount: integer().notNull(),
    // Marcas y categorías que no existen, con cuántas filas las usan (IMP-13).
    newBrands: jsonb().notNull().default([]),
    newCategories: jsonb().notNull().default([]),
    // Ubicaciones de la sucursal del lote que no existen y se crearían (normalizadas), con sus filas.
    // Aplicar exige aceptarlas (migración 0022).
    newLocations: jsonb().notNull().default([]),
    // Ubicaciones aceptadas antes de aplicar (POST /importaciones/:id/ubicaciones), normalizadas.
    acceptedLocations: jsonb().notNull().default([]),
    createdByUserId: uuid()
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
    appliedByUserId: uuid().references(() => appUser.id),
    appliedAt: timestamp({ withTimezone: true }),
    // Conteo de la aplicación (productos creados, filas omitidas, unidades, movimientos).
    appliedSummary: jsonb(),
    // Reversión (IMP-26): movimientos inversos en el kardex, nunca borrado.
    revertedByUserId: uuid().references(() => appUser.id),
    revertedAt: timestamp({ withTimezone: true }),
    revertReason: text(),
  },
  (t) => [
    uniqueIndex('import_batch_file_uq').on(t.organizationId, t.fileHash),
    check('import_batch_format_ck', sql`${t.format} IN ('xlsx', 'csv')`),
    check(
      'import_batch_applied_ck',
      sql`(${t.status} IN ('APPLIED', 'REVERTED')) = (${t.appliedAt} IS NOT NULL)
        AND (${t.appliedAt} IS NULL) = (${t.appliedByUserId} IS NULL)`,
    ),
    check('import_batch_errors_ck', sql`(${t.status} = 'WITH_ERRORS') = (${t.errorCount} > 0)`),
    check(
      'import_batch_reverted_ck',
      sql`(${t.status} = 'REVERTED') = (${t.revertedAt} IS NOT NULL)
        AND (${t.revertedAt} IS NULL) = (${t.revertedByUserId} IS NULL)
        AND (${t.revertedAt} IS NULL) = (${t.revertReason} IS NULL)`,
    ),
  ],
);

export const importBatchRow = pgTable(
  'import_batch_row',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    batchId: uuid()
      .notNull()
      .references(() => importBatch.id),
    // Número de fila de Excel (el encabezado es la 1).
    rowNumber: integer().notNull(),
    // La fila normalizada (normalizeProductRow), tal como se validó.
    data: jsonb().notNull(),
    // Producto que ya existía con ese código interno (IMP-12): la fila no crea nada.
    existingProductId: uuid().references(() => product.id),
    // Producto que creó la aplicación.
    productId: uuid().references(() => product.id),
  },
  (t) => [uniqueIndex('import_batch_row_uq').on(t.batchId, t.rowNumber)],
);

export const importRowIssue = pgTable(
  'import_row_issue',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    batchId: uuid()
      .notNull()
      .references(() => importBatch.id),
    sheet: text().notNull(),
    rowNumber: integer().notNull(),
    field: text(),
    severity: text().notNull(),
    code: text().notNull(),
    message: text().notNull(),
  },
  (t) => [
    index('import_row_issue_batch_idx').on(t.batchId, t.rowNumber),
    check('import_row_issue_severity_ck', sql`${t.severity} IN ('ERROR', 'WARNING')`),
  ],
);
