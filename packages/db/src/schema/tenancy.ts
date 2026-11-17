import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.js';

// Conceptual: organizacion. El MVP opera con una sola, pero todas las tablas principales la referencian (CLAUDE.md §5).
// slug identifica la organización en el login cuando hay más de una (ADR-005); con una sola, el
// servidor la resuelve sin pedirlo.
export const organization = pgTable(
  'organization',
  {
    id: id(),
    name: text().notNull(),
    slug: text(),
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
