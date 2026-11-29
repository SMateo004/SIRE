import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  brand,
  category,
  type Database,
  marginPolicy,
  organizationSetting,
  type Transaction,
} from '@sisrep/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { BELOW_MARGIN_SETTING } from '../../sales/index.js';
import { marginPermissionRequired, setMarginPolicy } from './margin-policy.js';
import type { Actor } from './products.service.js';

// Categorías (dos niveles, CAT-03), marcas, margen mínimo por categoría y global, y el interruptor
// que hace que vender por debajo del margen pida autorización (ADR-017, D-05, V-6).
//
// [SUPUESTO P-7] Nombres de categoría y de marca únicos sin distinguir mayúsculas (migración 0018):
// "Bosch" y "BOSCH" son la misma marca; en categorías, dentro del mismo nivel y padre.
// [SUPUESTO V-20] El interruptor es configuración de la organización (configuracion.gestionar), no
// política de precios: no pide precio.editar.

export interface CategoryRecord {
  id: string;
  name: string;
  parentId: string | null;
  minMargin: string | null;
}

export interface MarginSettings {
  globalMinMargin: string | null;
  belowMarginRequiresAuthorization: boolean;
}

const fail = (status: number, code: string, message: string) =>
  new PublicHttpError(status, code, message);

const CATEGORY_NAME_CONSTRAINTS = [
  'category_org_parent_name_uq',
  'category_org_root_lower_name_uq',
  'category_org_parent_lower_name_uq',
];
const BRAND_NAME_CONSTRAINTS = ['brand_org_name_uq', 'brand_org_lower_name_uq'];

function uniqueConstraint(error: unknown): string | null {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const pg = cause as { code?: string; constraint?: string };
  return pg.code === '23505' ? (pg.constraint ?? '') : null;
}

@Injectable()
export class CatalogSettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // --- Categorías ----------------------------------------------------------------------------------

  async createCategory(
    actor: Actor,
    input: { name: string; parentId?: string | null | undefined },
  ): Promise<CategoryRecord> {
    try {
      return await this.db.transaction(async (tx) => {
        const parentId = input.parentId ?? null;
        if (parentId) {
          const [parent] = await tx
            .select({ parentId: category.parentId })
            .from(category)
            .where(
              and(eq(category.id, parentId), eq(category.organizationId, actor.organizationId)),
            );
          if (!parent) {
            throw fail(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'CATEGORY_NOT_FOUND',
              'La categoría padre no existe.',
            );
          }
          // CAT-03: dos niveles. El padre tiene que ser de primer nivel.
          if (parent.parentId !== null) {
            throw fail(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'CATEGORY_DEPTH',
              'Las categorías tienen dos niveles: la categoría padre ya es una subcategoría.',
            );
          }
        }
        const [row] = await tx
          .insert(category)
          .values({ organizationId: actor.organizationId, name: input.name.trim(), parentId })
          .returning({ id: category.id, name: category.name, parentId: category.parentId });
        await this.audit.record(tx, {
          action: 'category.created',
          entityType: 'category',
          entityId: row!.id,
          after: { name: row!.name, parentId: row!.parentId },
        });
        return { ...row!, minMargin: null };
      });
    } catch (error) {
      if (CATEGORY_NAME_CONSTRAINTS.includes(uniqueConstraint(error) ?? '')) {
        throw fail(
          HttpStatus.CONFLICT,
          'CATEGORY_EXISTS',
          'Ya hay una categoría con ese nombre en el mismo nivel.',
        );
      }
      throw error;
    }
  }

  async listCategories(organizationId: string): Promise<CategoryRecord[]> {
    const rows = await this.db
      .select({
        id: category.id,
        name: category.name,
        parentId: category.parentId,
        minMargin: marginPolicy.minMargin,
      })
      .from(category)
      .leftJoin(
        marginPolicy,
        and(
          eq(marginPolicy.organizationId, category.organizationId),
          eq(marginPolicy.level, 'CATEGORY'),
          eq(marginPolicy.categoryId, category.id),
        ),
      )
      .where(eq(category.organizationId, organizationId))
      .orderBy(asc(category.name), asc(category.id));
    return rows.map((r) => ({ ...r, minMargin: r.minMargin ?? null }));
  }

  async setCategoryMargin(
    actor: Actor,
    categoryId: string,
    minMargin: string | null,
  ): Promise<{ categoryId: string; minMargin: string | null }> {
    if (!actor.canEditMargins) throw marginPermissionRequired();
    return this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({ id: category.id })
        .from(category)
        .where(and(eq(category.id, categoryId), eq(category.organizationId, actor.organizationId)));
      if (!found) throw new NotFoundException();
      await setMarginPolicy(
        tx,
        this.audit,
        actor.organizationId,
        { level: 'CATEGORY', categoryId },
        minMargin,
      );
      return { categoryId, minMargin: await this.policyOf(tx, actor.organizationId, categoryId) };
    });
  }

  // --- Marcas --------------------------------------------------------------------------------------

  /**
   * Marcas y categorías de primer nivel dentro de la transacción de quien llama (el importador las
   * crea al aplicar un lote, si el usuario las aceptó). Se auditan una por una, como el alta normal.
   */
  async createNamedIn(
    tx: Transaction,
    actor: Actor,
    kind: 'brand' | 'category',
    name: string,
  ): Promise<string> {
    const table = kind === 'brand' ? brand : category;
    const [row] = await tx
      .insert(table)
      .values({ organizationId: actor.organizationId, name: name.trim() })
      .returning({ id: table.id, name: table.name });
    await this.audit.record(tx, {
      action: kind === 'brand' ? 'brand.created' : 'category.created',
      entityType: kind,
      entityId: row!.id,
      after: kind === 'brand' ? { name: row!.name } : { name: row!.name, parentId: null },
    });
    return row!.id;
  }

  async createBrand(actor: Actor, name: string): Promise<{ id: string; name: string }> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(brand)
          .values({ organizationId: actor.organizationId, name: name.trim() })
          .returning({ id: brand.id, name: brand.name });
        await this.audit.record(tx, {
          action: 'brand.created',
          entityType: 'brand',
          entityId: row!.id,
          after: { name: row!.name },
        });
        return row!;
      });
    } catch (error) {
      if (BRAND_NAME_CONSTRAINTS.includes(uniqueConstraint(error) ?? '')) {
        throw fail(HttpStatus.CONFLICT, 'BRAND_EXISTS', 'Ya hay una marca con ese nombre.');
      }
      throw error;
    }
  }

  listBrands(organizationId: string): Promise<{ id: string; name: string }[]> {
    return this.db
      .select({ id: brand.id, name: brand.name })
      .from(brand)
      .where(eq(brand.organizationId, organizationId))
      .orderBy(asc(brand.name), asc(brand.id));
  }

  // --- Margen global e interruptor -----------------------------------------------------------------

  async marginSettings(organizationId: string): Promise<MarginSettings> {
    const [global] = await this.db
      .select({ minMargin: marginPolicy.minMargin })
      .from(marginPolicy)
      .where(
        and(eq(marginPolicy.organizationId, organizationId), eq(marginPolicy.level, 'GLOBAL')),
      );
    const [setting] = await this.db
      .select({ value: organizationSetting.value })
      .from(organizationSetting)
      .where(
        and(
          eq(organizationSetting.organizationId, organizationId),
          eq(organizationSetting.key, BELOW_MARGIN_SETTING),
        ),
      );
    return {
      globalMinMargin: global?.minMargin ?? null,
      // Como lo lee ventas: un valor que no es booleano cuenta como apagado.
      belowMarginRequiresAuthorization: setting?.value === true,
    };
  }

  async setGlobalMargin(actor: Actor, minMargin: string | null): Promise<MarginSettings> {
    if (!actor.canEditMargins) throw marginPermissionRequired();
    await this.db.transaction((tx) =>
      setMarginPolicy(tx, this.audit, actor.organizationId, { level: 'GLOBAL' }, minMargin),
    );
    return this.marginSettings(actor.organizationId);
  }

  async setBelowMarginSwitch(actor: Actor, enabled: boolean): Promise<MarginSettings> {
    await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select({ value: organizationSetting.value })
        .from(organizationSetting)
        .where(
          and(
            eq(organizationSetting.organizationId, actor.organizationId),
            eq(organizationSetting.key, BELOW_MARGIN_SETTING),
          ),
        )
        .for('update');
      if (current?.value === enabled) return;
      await tx
        .insert(organizationSetting)
        .values({ organizationId: actor.organizationId, key: BELOW_MARGIN_SETTING, value: enabled })
        .onConflictDoUpdate({
          target: [organizationSetting.organizationId, organizationSetting.key],
          set: { value: enabled, updatedAt: sql`now()` },
        });
      await this.audit.record(tx, {
        action: 'setting.changed',
        entityType: 'organization_setting',
        entityId: actor.organizationId,
        before: current ? { key: BELOW_MARGIN_SETTING, value: current.value } : null,
        after: { key: BELOW_MARGIN_SETTING, value: enabled },
      });
    });
    return this.marginSettings(actor.organizationId);
  }

  private async policyOf(
    tx: Transaction,
    organizationId: string,
    categoryId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ minMargin: marginPolicy.minMargin })
      .from(marginPolicy)
      .where(
        and(
          eq(marginPolicy.organizationId, organizationId),
          eq(marginPolicy.level, 'CATEGORY'),
          eq(marginPolicy.categoryId, categoryId),
        ),
      );
    return row?.minMargin ?? null;
  }
}
