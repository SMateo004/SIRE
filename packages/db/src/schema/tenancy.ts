import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.js';

export const organizationStatus = pgEnum('organization_status', ['ACTIVE', 'SUSPENDED']);

// Conceptual: organizacion, una tienda de las que alquilan el sistema (ADR-039). slug es el «código
// de tienda» del login; sin código, con una sola tienda el servidor la resuelve.
export const organization = pgTable(
  'organization',
  {
    id: id(),
    name: text().notNull(),
    // createOrganization siempre lo da; el valor por defecto cubre inserciones directas.
    slug: text()
      .notNull()
      .default(sql`'t-' || left(replace(gen_random_uuid()::text, '-', ''), 12)`),
    status: organizationStatus().notNull().default('ACTIVE'),
    businessType: text().notNull().default('AUTOPARTS'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organization_slug_uq').on(t.slug),
    check('organization_slug_check', sql`${t.slug} ~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'`),
  ],
);

// Conceptual: sucursal. Como máximo una central por organización (SUC-01; su significado depende de E-05).
export const branch = pgTable(
  'branch',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    code: text().notNull(),
    name: text().notNull(),
    isCentral: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Para las referencias compuestas de inventario y compras (migración 0014).
    unique('branch_org_id_uq').on(t.organizationId, t.id),
    uniqueIndex('branch_org_code_uq').on(t.organizationId, t.code),
    uniqueIndex('branch_one_central_uq')
      .on(t.organizationId)
      .where(sql`${t.isCentral}`),
  ],
);

// Ajustes por organización (CFG-01). La aplicación valida cada clave con su esquema zod.
export const organizationSetting = pgTable(
  'organization_setting',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    key: text().notNull(),
    value: jsonb().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.key] })],
);

// Números correlativos de venta, cotización y transferencia, uno por tienda (ADR-039). Los asigna un
// trigger al insertar; la fila queda bloqueada hasta el commit, así dos documentos no repiten número.
export const documentCounter = pgTable(
  'document_counter',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organization.id),
    kind: text().notNull(),
    lastValue: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.kind] }),
    check('document_counter_kind_check', sql`${t.kind} in ('SALE', 'QUOTE', 'TRANSFER')`),
  ],
);
