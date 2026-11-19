import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  branch,
  brand,
  category,
  type Database,
  location,
  marginPolicy,
  organizationSetting,
  product,
  productBranch,
  productCode,
  type Transaction,
} from '@sisrep/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { normalizeLocation } from '../../inventory/index.js';
import { BELOW_MARGIN_SETTING } from '../../sales/index.js';

// Alta y edición de productos, categorías y marcas, y el margen mínimo por producto, categoría y
// global con el interruptor de la alerta (ADR-017, 2026-11-19). No toca compatibilidad, vehículos
// ni equivalencias: esperan al dueño (Q-3, Q-6, Q-8).

export type EditableCodeType = 'OEM' | 'SUPPLIER' | 'EAN' | 'OTHER';
export interface CodeInput {
  type: EditableCodeType;
  code: string;
}
export interface LocationInput {
  branchId: string;
  location: string;
}

export interface Actor {
  organizationId: string;
  userId: string;
  // precio.editar: el margen mínimo es parte de la política de precios (CLAUDE.md §4).
  canEditMargins: boolean;
}

export interface CreateProductInput {
  name: string;
  sku?: string | undefined;
  categoryId?: string | null | undefined;
  brandId?: string | null | undefined;
  codes?: readonly CodeInput[] | undefined;
  locations?: readonly LocationInput[] | undefined;
  minMargin?: string | null | undefined;
}

export interface UpdateProductInput {
  name?: string | undefined;
  categoryId?: string | null | undefined;
  brandId?: string | null | undefined;
  status?: 'ACTIVE' | 'DISCONTINUED' | undefined;
  addCodes?: readonly CodeInput[] | undefined;
  removeCodes?: readonly CodeInput[] | undefined;
  locations?: readonly LocationInput[] | undefined;
  minMargin?: string | null | undefined;
}

export interface ProductView {
  id: string;
  sku: string;
  name: string;
  categoryId: string | null;
  brandId: string | null;
  status: 'ACTIVE' | 'DISCONTINUED';
  priceStatus: 'PRICE_PENDING' | 'SELLABLE';
  codes: { type: string; code: string }[];
  locations: { branchId: string; location: string }[];
  minMargin: string | null;
}

// Tasas como texto, sin float: '0.25' y '0.2500' son la misma.
const sameRate = (a: string, b: string): boolean => {
  const fixed = (v: string) => {
    const [int, dec = ''] = v.split('.');
    return `${Number.parseInt(int!, 10)}.${dec.padEnd(4, '0')}`;
  };
  return fixed(a) === fixed(b);
};

const err = (status: number, code: string, message: string) =>
  new PublicHttpError(status, code, message);

function pgError(error: unknown): { code?: string; constraint?: string } {
  return ((error as { cause?: unknown }).cause ?? error) as { code?: string; constraint?: string };
}

// Traduce las restricciones únicas de la base a errores con nombre; lo demás sigue de largo.
function translateUnique(error: unknown): never {
  const pg = pgError(error);
  if (pg.code === '23505') {
    if (
      pg.constraint === 'product_org_sku_uq' ||
      pg.constraint === 'product_code_org_unique_types_uq'
    ) {
      throw err(HttpStatus.CONFLICT, 'CODE_TAKEN', 'Ese SKU o código EAN ya es de otro producto.');
    }
    if (pg.constraint === 'product_code_product_type_code_uq') {
      throw err(HttpStatus.CONFLICT, 'DUPLICATE_CODE', 'El producto ya tiene ese código.');
    }
    if (pg.constraint === 'category_org_parent_name_uq') {
      throw err(HttpStatus.CONFLICT, 'CATEGORY_EXISTS', 'Ya hay una categoría con ese nombre.');
    }
    if (pg.constraint === 'brand_org_name_uq') {
      throw err(HttpStatus.CONFLICT, 'BRAND_EXISTS', 'Ya hay una marca con ese nombre.');
    }
  }
  throw error;
}

@Injectable()
export class CatalogService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // --- Productos ---------------------------------------------------------------------------------

  async createProduct(actor: Actor, input: CreateProductInput): Promise<ProductView> {
    if (input.minMargin !== undefined && input.minMargin !== null) this.requireMargins(actor);
    try {
      return await this.db.transaction(async (tx) => {
        await this.assertReferences(tx, actor.organizationId, input);
        const [row] = await tx
          .insert(product)
          .values({
            organizationId: actor.organizationId,
            // Vacío: lo genera el trigger product_assign_sku (ADR-027 §1).
            sku: input.sku ?? '',
            name: input.name,
            categoryId: input.categoryId ?? null,
            brandId: input.brandId ?? null,
          })
          .returning({ id: product.id });
        const productId = row!.id;
        await this.addCodes(tx, actor.organizationId, productId, input.codes ?? []);
        await this.assignLocations(tx, actor.organizationId, productId, input.locations ?? []);
        const view = await this.loadProduct(tx, actor.organizationId, productId);
        await this.audit.record(tx, {
          action: 'product.created',
          entityType: 'product',
          entityId: productId,
          after: this.auditSnapshot(view),
        });
        if (input.minMargin !== undefined && input.minMargin !== null) {
          await this.setPolicy(
            tx,
            actor.organizationId,
            { level: 'PRODUCT', productId },
            input.minMargin,
          );
          view.minMargin = input.minMargin;
        }
        return view;
      });
    } catch (error) {
      translateUnique(error);
    }
  }

  async updateProduct(
    actor: Actor,
    productId: string,
    input: UpdateProductInput,
  ): Promise<ProductView> {
    if (input.minMargin !== undefined) this.requireMargins(actor);
    try {
      return await this.db.transaction(async (tx) => {
        // Cerrojo del producto: dos ediciones a la vez quedan una después de la otra, y el "antes"
        // de la auditoría es el que de verdad estaba.
        const [locked] = await tx
          .select({ id: product.id })
          .from(product)
          .where(and(eq(product.id, productId), eq(product.organizationId, actor.organizationId)))
          .for('update');
        if (!locked) throw new NotFoundException();
        await this.assertReferences(tx, actor.organizationId, input);
        const before = await this.loadProduct(tx, actor.organizationId, productId);

        const fields: Partial<typeof product.$inferInsert> = {};
        if (input.name !== undefined) fields.name = input.name;
        if (input.categoryId !== undefined) fields.categoryId = input.categoryId;
        if (input.brandId !== undefined) fields.brandId = input.brandId;
        if (input.status !== undefined) fields.status = input.status;
        if (Object.keys(fields).length > 0) {
          await tx.update(product).set(fields).where(eq(product.id, productId));
        }
        if (input.removeCodes && input.removeCodes.length > 0) {
          await this.removeCodes(tx, productId, input.removeCodes);
        }
        await this.addCodes(tx, actor.organizationId, productId, input.addCodes ?? []);
        await this.assignLocations(tx, actor.organizationId, productId, input.locations ?? []);

        const after = await this.loadProduct(tx, actor.organizationId, productId);
        const beforeSnapshot = this.auditSnapshot(before);
        const afterSnapshot = this.auditSnapshot(after);
        if (JSON.stringify(beforeSnapshot) !== JSON.stringify(afterSnapshot)) {
          await this.audit.record(tx, {
            action: 'product.updated',
            entityType: 'product',
            entityId: productId,
            before: beforeSnapshot,
            after: afterSnapshot,
          });
        }
        if (input.minMargin !== undefined) {
          await this.setPolicy(
            tx,
            actor.organizationId,
            { level: 'PRODUCT', productId },
            input.minMargin,
          );
        }
        return {
          ...after,
          minMargin: await this.productMargin(tx, actor.organizationId, productId),
        };
      });
    } catch (error) {
      translateUnique(error);
    }
  }

  async getProduct(organizationId: string, productId: string): Promise<ProductView> {
    return this.db.transaction(async (tx) => {
      const view = await this.loadProduct(tx, organizationId, productId);
      return { ...view, minMargin: await this.productMargin(tx, organizationId, productId) };
    });
  }

  // --- Categorías y marcas -----------------------------------------------------------------------

  async createCategory(
    actor: Actor,
    input: { name: string; parentId?: string | null | undefined },
  ): Promise<{ id: string; name: string; parentId: string | null; minMargin: string | null }> {
    try {
      return await this.db.transaction(async (tx) => {
        if (input.parentId) await this.assertCategory(tx, actor.organizationId, input.parentId);
        const [row] = await tx
          .insert(category)
          .values({
            organizationId: actor.organizationId,
            name: input.name,
            parentId: input.parentId ?? null,
          })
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
      translateUnique(error);
    }
  }

  async listCategories(organizationId: string) {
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

  async setCategoryMargin(actor: Actor, categoryId: string, minMargin: string | null) {
    this.requireMargins(actor);
    return this.db.transaction(async (tx) => {
      await this.assertCategory(tx, actor.organizationId, categoryId, NotFoundException);
      await this.setPolicy(tx, actor.organizationId, { level: 'CATEGORY', categoryId }, minMargin);
      return { categoryId, minMargin };
    });
  }

  async createBrand(actor: Actor, name: string): Promise<{ id: string; name: string }> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(brand)
          .values({ organizationId: actor.organizationId, name })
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
      translateUnique(error);
    }
  }

  listBrands(organizationId: string) {
    return this.db
      .select({ id: brand.id, name: brand.name })
      .from(brand)
      .where(eq(brand.organizationId, organizationId))
      .orderBy(asc(brand.name), asc(brand.id));
  }

  // --- Margen global e interruptor ---------------------------------------------------------------

  async marginSettings(organizationId: string) {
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
      // Lo mismo que lee ventas: un valor que no es booleano cuenta como apagado.
      belowMarginRequiresAuthorization: setting?.value === true,
    };
  }

  async setGlobalMargin(actor: Actor, minMargin: string | null) {
    this.requireMargins(actor);
    await this.db.transaction((tx) =>
      this.setPolicy(tx, actor.organizationId, { level: 'GLOBAL' }, minMargin),
    );
    return this.marginSettings(actor.organizationId);
  }

  async setBelowMarginSwitch(actor: Actor, enabled: boolean) {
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
        before: current ? { key: BELOW_MARGIN_SETTING, value: current.value as boolean } : null,
        after: { key: BELOW_MARGIN_SETTING, value: enabled },
      });
    });
    return this.marginSettings(actor.organizationId);
  }

  // --- Internos ----------------------------------------------------------------------------------

  private requireMargins(actor: Actor): void {
    if (!actor.canEditMargins) {
      throw err(
        HttpStatus.FORBIDDEN,
        'MARGIN_PERMISSION_REQUIRED',
        'Cambiar el margen mínimo requiere el permiso precio.editar.',
      );
    }
  }

  private async assertReferences(
    tx: Transaction,
    organizationId: string,
    input: { categoryId?: string | null | undefined; brandId?: string | null | undefined },
  ): Promise<void> {
    if (input.categoryId) await this.assertCategory(tx, organizationId, input.categoryId);
    if (input.brandId) {
      const [found] = await tx
        .select({ id: brand.id })
        .from(brand)
        .where(and(eq(brand.id, input.brandId), eq(brand.organizationId, organizationId)));
      if (!found) {
        throw err(HttpStatus.UNPROCESSABLE_ENTITY, 'BRAND_NOT_FOUND', 'La marca no existe.');
      }
    }
  }

  private async assertCategory(
    tx: Transaction,
    organizationId: string,
    categoryId: string,
    NotFound?: typeof NotFoundException,
  ): Promise<void> {
    const [found] = await tx
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.id, categoryId), eq(category.organizationId, organizationId)));
    if (found) return;
    if (NotFound) throw new NotFound();
    throw err(HttpStatus.UNPROCESSABLE_ENTITY, 'CATEGORY_NOT_FOUND', 'La categoría no existe.');
  }

  private async addCodes(
    tx: Transaction,
    organizationId: string,
    productId: string,
    codes: readonly CodeInput[],
  ): Promise<void> {
    if (codes.length === 0) return;
    await tx
      .insert(productCode)
      .values(codes.map((c) => ({ organizationId, productId, type: c.type, code: c.code })));
  }

  private async removeCodes(
    tx: Transaction,
    productId: string,
    codes: readonly CodeInput[],
  ): Promise<void> {
    for (const c of codes) {
      const removed = await tx
        .delete(productCode)
        .where(
          and(
            eq(productCode.productId, productId),
            eq(productCode.type, c.type),
            eq(productCode.normalizedCode, sql`normalize_code(${c.code})`),
          ),
        )
        .returning({ id: productCode.id });
      if (removed.length === 0) {
        throw err(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CODE_NOT_FOUND',
          `El producto no tiene el código ${c.type} ${c.code}.`,
        );
      }
    }
  }

  // Ubicación inicial por sucursal (D-07: una sola por producto y sucursal). Si ya tiene una, la
  // misma no cambia nada y otra es una reubicación (stock.reubicar), que no se hace aquí.
  private async assignLocations(
    tx: Transaction,
    organizationId: string,
    productId: string,
    locations: readonly LocationInput[],
  ): Promise<void> {
    if (locations.length === 0) return;
    const branchIds = [...new Set(locations.map((l) => l.branchId))];
    if (branchIds.length !== locations.length) {
      throw err(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'DUPLICATE_BRANCH',
        'Una sola ubicación por sucursal.',
      );
    }
    const branches = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(
        and(
          eq(branch.organizationId, organizationId),
          inArray(branch.id, branchIds),
          eq(branch.active, true),
        ),
      );
    if (branches.length !== branchIds.length) {
      throw err(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRANCH_NOT_FOUND',
        'La sucursal no existe o no está activa.',
      );
    }
    for (const wanted of locations) {
      const code = normalizeLocation(wanted.location);
      const [current] = await tx
        .select({ code: location.code })
        .from(productBranch)
        .innerJoin(location, eq(location.id, productBranch.locationId))
        .where(
          and(eq(productBranch.productId, productId), eq(productBranch.branchId, wanted.branchId)),
        );
      if (current) {
        if (current.code === code) continue;
        throw err(
          HttpStatus.CONFLICT,
          'LOCATION_MISMATCH',
          `El producto ya está en ${current.code} en esa sucursal. Cambiar de ubicación es una ` +
            'reubicación, no una edición del producto.',
        );
      }
      await tx
        .insert(location)
        .values({ organizationId, branchId: wanted.branchId, code })
        .onConflictDoNothing();
      const [place] = await tx
        .select({ id: location.id, kind: location.kind })
        .from(location)
        .where(and(eq(location.branchId, wanted.branchId), eq(location.code, code)));
      if (place!.kind !== 'ZONE') {
        throw err(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'LOCATION_NOT_ZONE',
          'La ubicación virtual de tránsito no se asigna a un producto.',
        );
      }
      await tx.insert(productBranch).values({
        organizationId,
        productId,
        branchId: wanted.branchId,
        locationId: place!.id,
      });
    }
  }

  private async setPolicy(
    tx: Transaction,
    organizationId: string,
    target:
      | { level: 'PRODUCT'; productId: string }
      | { level: 'CATEGORY'; categoryId: string }
      | { level: 'GLOBAL' },
    minMargin: string | null,
  ): Promise<void> {
    const productId = target.level === 'PRODUCT' ? target.productId : null;
    const categoryId = target.level === 'CATEGORY' ? target.categoryId : null;
    const where = and(
      eq(marginPolicy.organizationId, organizationId),
      eq(marginPolicy.level, target.level),
      productId ? eq(marginPolicy.productId, productId) : isNull(marginPolicy.productId),
      categoryId ? eq(marginPolicy.categoryId, categoryId) : isNull(marginPolicy.categoryId),
    );
    const [current] = await tx
      .select({ id: marginPolicy.id, minMargin: marginPolicy.minMargin })
      .from(marginPolicy)
      .where(where)
      .for('update');
    const previous = current?.minMargin ?? null;
    if (previous === null && minMargin === null) return;
    if (previous !== null && minMargin !== null && sameRate(previous, minMargin)) return;
    let entityId: string;
    if (minMargin === null) {
      await tx.delete(marginPolicy).where(eq(marginPolicy.id, current!.id));
      entityId = current!.id;
    } else if (current) {
      await tx
        .update(marginPolicy)
        .set({ minMargin, updatedAt: sql`now()` })
        .where(eq(marginPolicy.id, current.id));
      entityId = current.id;
    } else {
      const [row] = await tx
        .insert(marginPolicy)
        .values({ organizationId, level: target.level, productId, categoryId, minMargin })
        .returning({ id: marginPolicy.id });
      entityId = row!.id;
    }
    const snapshot = (value: string | null) =>
      value === null ? null : { level: target.level, productId, categoryId, minMargin: value };
    await this.audit.record(tx, {
      action: 'margin_policy.changed',
      entityType: 'margin_policy',
      entityId,
      before: snapshot(previous),
      after: snapshot(minMargin === null ? null : minMargin),
    });
  }

  private async productMargin(
    tx: Transaction,
    organizationId: string,
    productId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ minMargin: marginPolicy.minMargin })
      .from(marginPolicy)
      .where(
        and(
          eq(marginPolicy.organizationId, organizationId),
          eq(marginPolicy.level, 'PRODUCT'),
          eq(marginPolicy.productId, productId),
        ),
      );
    return row?.minMargin ?? null;
  }

  private async loadProduct(
    tx: Transaction,
    organizationId: string,
    productId: string,
  ): Promise<ProductView> {
    const [row] = await tx
      .select({
        id: product.id,
        sku: product.sku,
        name: product.name,
        categoryId: product.categoryId,
        brandId: product.brandId,
        status: product.status,
        priceStatus: product.priceStatus,
      })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    if (!row) throw new NotFoundException();
    const codes = await tx
      .select({ type: productCode.type, code: productCode.code })
      .from(productCode)
      .where(eq(productCode.productId, productId))
      .orderBy(asc(productCode.type), asc(productCode.normalizedCode));
    const locations = await tx
      .select({ branchId: productBranch.branchId, location: location.code })
      .from(productBranch)
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .where(eq(productBranch.productId, productId))
      .orderBy(asc(productBranch.branchId));
    return { ...row, codes, locations, minMargin: null };
  }

  // Sin el margen: va en su propio evento (margin_policy.changed).
  private auditSnapshot(view: ProductView) {
    return {
      sku: view.sku,
      name: view.name,
      categoryId: view.categoryId,
      brandId: view.brandId,
      status: view.status,
      codes: view.codes.map((c) => `${c.type}:${c.code}`),
      locations: view.locations.map((l) => `${l.branchId}:${l.location}`),
    };
  }
}
