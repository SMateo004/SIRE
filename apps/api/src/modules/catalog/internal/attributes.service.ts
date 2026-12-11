import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  attributeDefinition,
  attributeDefinitionCategory,
  category,
  type Database,
  type Transaction,
} from '@sisrep/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import type { AttributeDataType } from './attributes.js';

// Atributos de producto que define el admin sin tocar código (CLAUDE.md §3, ADR-027 §6). La clave y el
// tipo no se cambian una vez creado el atributo (el producto ya guarda valores con esa clave). Lo que
// los productos ya usan no se puede quitar de debajo: ni un valor de la lista, ni una categoría, ni el
// atributo entero.
//
// [SUPUESTO S-19] Pasar un atributo a «obligatorio» no toca a los productos que ya existen sin valor:
// se les exige la próxima vez que se guarde el producto.

const fail = (status: number, code: string, message: string) =>
  new PublicHttpError(status, code, message);

export interface AttributeInput {
  label: string;
  unitLabel: string | null;
  options: string[] | null;
  required: boolean;
  filterable: boolean;
  categoryIds: string[];
}

export interface AttributeCreateInput extends AttributeInput {
  key: string;
  dataType: AttributeDataType;
}

export interface AttributeRecord extends AttributeInput {
  id: string;
  key: string;
  dataType: AttributeDataType;
  /** Cuántos productos ya tienen un valor para este atributo. */
  productCount: number;
}

type Row = typeof attributeDefinition.$inferSelect;

@Injectable()
export class AttributesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string): Promise<AttributeRecord[]> {
    const rows = await this.db
      .select()
      .from(attributeDefinition)
      .where(eq(attributeDefinition.organizationId, organizationId))
      .orderBy(asc(attributeDefinition.label));
    const links = await this.db
      .select()
      .from(attributeDefinitionCategory)
      .where(eq(attributeDefinitionCategory.organizationId, organizationId));
    const counts = await this.db.execute<{ key: string; n: string }>(sql`
      select d.key, count(p.id)::text as n
      from attribute_definition d
      left join product p on p.organization_id = d.organization_id and p.attributes ? d.key
      where d.organization_id = ${organizationId}
      group by d.key`);
    const byKey = new Map(counts.rows.map((r) => [r.key, Number(r.n)]));
    return rows.map((r) => this.record(r, links, byKey.get(r.key) ?? 0));
  }

  async create(organizationId: string, input: AttributeCreateInput): Promise<AttributeRecord> {
    this.checkShape(input.dataType, input.options);
    try {
      return await this.db.transaction(async (tx) => {
        await this.checkCategories(tx, organizationId, input.categoryIds);
        const [row] = await tx
          .insert(attributeDefinition)
          .values({
            organizationId,
            key: input.key,
            label: input.label,
            dataType: input.dataType,
            unitLabel: input.unitLabel,
            options: input.options,
            required: input.required,
            filterable: input.filterable,
          })
          .returning();
        await this.setCategories(tx, organizationId, row!.id, input.categoryIds);
        await this.audit.record(tx, {
          action: 'attribute.created',
          entityType: 'attribute_definition',
          entityId: row!.id,
          after: this.snapshot(row!, input.categoryIds),
        });
        return this.record(
          row!,
          input.categoryIds.map((c) => ({ attributeDefinitionId: row!.id, categoryId: c })),
          0,
        );
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause ?? error;
      if ((cause as { code?: string }).code === '23505') {
        throw fail(HttpStatus.CONFLICT, 'ATTRIBUTE_EXISTS', 'Ya hay un atributo con esa clave.');
      }
      throw error;
    }
  }

  async update(
    organizationId: string,
    id: string,
    input: AttributeInput,
    reason: string,
  ): Promise<AttributeRecord> {
    return this.db.transaction(async (tx) => {
      const current = await this.lock(tx, organizationId, id);
      this.checkShape(current.dataType, input.options);
      await this.checkCategories(tx, organizationId, input.categoryIds);
      const before = await this.categoryIdsOf(tx, id);

      // Quitar un valor de la lista que algún producto ya usa dejaría a ese producto fuera de la regla.
      const removed = ((current.options as string[] | null) ?? []).filter(
        (option) => !(input.options ?? []).includes(option),
      );
      if (removed.length > 0) {
        const used = await tx.execute<{ value: string }>(sql`
          select distinct p.attributes ->> ${current.key} as value from product p
          where p.organization_id = ${organizationId}
            and p.attributes ->> ${current.key} in (${sql.join(
              removed.map((r) => sql`${r}`),
              sql`, `,
            )})`);
        if (used.rows.length > 0) {
          throw fail(
            HttpStatus.CONFLICT,
            'OPTION_IN_USE',
            `Hay productos que usan ${used.rows.map((r) => `«${r.value}»`).join(', ')}: no se puede quitar de la lista.`,
          );
        }
      }
      // Limitar el atributo a ciertas categorías con productos de otras que ya lo tienen.
      if (input.categoryIds.length > 0) {
        const stranded = await tx.execute<{ n: string }>(sql`
          select count(*)::text as n from product p
          where p.organization_id = ${organizationId} and p.attributes ? ${current.key}
            and (p.category_id is null or p.category_id not in (${sql.join(
              input.categoryIds.map((c) => sql`${c}::uuid`),
              sql`, `,
            )}))`);
        if (Number(stranded.rows[0]?.n ?? 0) > 0) {
          throw fail(
            HttpStatus.CONFLICT,
            'CATEGORY_IN_USE',
            'Hay productos de otras categorías que ya tienen este atributo: no se puede limitarlo a esas categorías.',
          );
        }
      }
      const [row] = await tx
        .update(attributeDefinition)
        .set({
          label: input.label,
          unitLabel: input.unitLabel,
          options: input.options,
          required: input.required,
          filterable: input.filterable,
          updatedAt: new Date(),
        })
        .where(eq(attributeDefinition.id, id))
        .returning();
      await this.setCategories(tx, organizationId, id, input.categoryIds);
      await this.audit.record(tx, {
        action: 'attribute.updated',
        entityType: 'attribute_definition',
        entityId: id,
        before: this.snapshot(current, before),
        after: this.snapshot(row!, input.categoryIds),
        reason,
      });
      const count = await this.productCount(tx, organizationId, current.key);
      return this.record(
        row!,
        input.categoryIds.map((c) => ({ attributeDefinitionId: id, categoryId: c })),
        count,
      );
    });
  }

  async remove(organizationId: string, id: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, organizationId, id);
      if ((await this.productCount(tx, organizationId, current.key)) > 0) {
        throw fail(
          HttpStatus.CONFLICT,
          'ATTRIBUTE_IN_USE',
          'Hay productos con este atributo: no se puede quitar.',
        );
      }
      const before = await this.categoryIdsOf(tx, id);
      await tx
        .delete(attributeDefinitionCategory)
        .where(eq(attributeDefinitionCategory.attributeDefinitionId, id));
      await tx.delete(attributeDefinition).where(eq(attributeDefinition.id, id));
      await this.audit.record(tx, {
        action: 'attribute.deleted',
        entityType: 'attribute_definition',
        entityId: id,
        before: this.snapshot(current, before),
        reason,
      });
    });
  }

  // --- internos ---------------------------------------------------------------------------------

  private checkShape(dataType: AttributeDataType, options: readonly string[] | null) {
    if (dataType === 'LIST' && (!options || options.length === 0)) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'OPTIONS_REQUIRED',
        'Una lista necesita al menos un valor.',
      );
    }
    if (dataType !== 'LIST' && options !== null) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'OPTIONS_NOT_ALLOWED',
        'Solo las listas llevan valores permitidos.',
      );
    }
  }

  private async lock(tx: Transaction, organizationId: string, id: string): Promise<Row> {
    const [row] = await tx
      .select()
      .from(attributeDefinition)
      .where(
        and(eq(attributeDefinition.id, id), eq(attributeDefinition.organizationId, organizationId)),
      )
      .for('update');
    if (!row) throw new NotFoundException();
    return row;
  }

  private async checkCategories(tx: Transaction, organizationId: string, ids: readonly string[]) {
    if (ids.length === 0) return;
    const found = await tx
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.organizationId, organizationId), inArray(category.id, [...ids])));
    if (found.length !== new Set(ids).size) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CATEGORY_NOT_FOUND',
        'Alguna categoría no existe.',
      );
    }
  }

  private async setCategories(
    tx: Transaction,
    organizationId: string,
    attributeId: string,
    ids: readonly string[],
  ) {
    await tx
      .delete(attributeDefinitionCategory)
      .where(eq(attributeDefinitionCategory.attributeDefinitionId, attributeId));
    const unique = [...new Set(ids)];
    if (unique.length > 0) {
      await tx.insert(attributeDefinitionCategory).values(
        unique.map((categoryId) => ({
          organizationId,
          attributeDefinitionId: attributeId,
          categoryId,
        })),
      );
    }
  }

  private async categoryIdsOf(tx: Transaction, attributeId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: attributeDefinitionCategory.categoryId })
      .from(attributeDefinitionCategory)
      .where(eq(attributeDefinitionCategory.attributeDefinitionId, attributeId));
    return rows.map((r) => r.id).sort();
  }

  private async productCount(
    tx: Transaction,
    organizationId: string,
    key: string,
  ): Promise<number> {
    const result = await tx.execute<{ n: string }>(sql`
      select count(*)::text as n from product
      where organization_id = ${organizationId} and attributes ? ${key}`);
    return Number(result.rows[0]?.n ?? 0);
  }

  private snapshot(row: Row, categoryIds: readonly string[]) {
    return {
      key: row.key,
      label: row.label,
      dataType: row.dataType,
      unitLabel: row.unitLabel,
      options: row.options,
      required: row.required,
      filterable: row.filterable,
      categoryIds: [...categoryIds].sort(),
    };
  }

  private record(
    row: Row,
    links: readonly { attributeDefinitionId: string; categoryId: string }[],
    productCount: number,
  ): AttributeRecord {
    return {
      id: row.id,
      key: row.key,
      label: row.label,
      dataType: row.dataType,
      unitLabel: row.unitLabel,
      options: Array.isArray(row.options) ? (row.options as string[]) : null,
      required: row.required,
      filterable: row.filterable,
      categoryIds: links
        .filter((l) => l.attributeDefinitionId === row.id)
        .map((l) => l.categoryId)
        .sort(),
      productCount,
    };
  }
}
