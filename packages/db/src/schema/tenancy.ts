import { sql } from 'drizzle-orm';
import { boolean, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.js';

// Conceptual: organizacion. El MVP opera con una sola, pero todas las tablas principales la referencian (CLAUDE.md §5).
export const organization = pgTable('organization', {
  id: id(),
  name: text().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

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
