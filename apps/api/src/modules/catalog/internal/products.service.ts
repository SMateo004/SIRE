import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  appUser,
  attributeDefinition,
  attributeDefinitionCategory,
  branch,
  brand,
  category,
  type Database,
  location,
  product,
  productBranch,
  productCode,
  type Transaction,
  unit,
} from '@sisrep/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import {
  PublicHttpError,
  ValidationError,
  type ValidationIssue,
} from '../../../infra/http/index.js';
import { normalizeLocation } from '../../inventory/index.js';
import {
  type AttributeDefinitionRule,
  type AttributeValue,
  validateAttributes,
} from './attributes.js';
import { marginPermissionRequired, productMinMargin, setMarginPolicy } from './margin-policy.js';

// Alta y edición de productos (ADR-027 §1, §2, §6 y §7). El producto nunca se borra: se descontinúa.
//
// [SUPUESTO P-1] El SKU se fija al dar de alta (informado o generado `SIS-0000001` por la base) y no
// se edita: el código INTERNAL que lo hace buscable lo crea un trigger solo al insertar.
// [SUPUESTO P-2] En la edición, los códigos no internos se agregan (addCodes) y se quitan
// (removeCodes); primero se quitan. Quitar uno que el producto no tiene es un error, no un no-op.
// [SUPUESTO P-5] La ubicación inicial por sucursal (D-07) se fija al dar de alta o al editar,
// mientras la sucursal no tenga una: la misma no cambia nada y otra es una reubicación
// (stock.reubicar), que no se hace aquí.
// [SUPUESTO P-6] El margen mínimo del producto se fija en el alta o la edición, pero pide además
// precio.editar (CLAUDE.md §4) y deja su propio evento margin_policy.changed.

export type EditableCodeType = 'OEM' | 'SUPPLIER' | 'EAN' | 'OTHER';
export type ProductStatus = 'ACTIVE' | 'DISCONTINUED';

export interface ProductCodeInput {
  type: EditableCodeType;
  code: string;
}

export interface LocationInput {
  branchId: string;
  location: string;
}

export interface Actor {
  organizationId: string;
  /** precio.editar: el margen mínimo es parte de la política de precios. */
  canEditMargins: boolean;
  /** Quien da de alta: queda en product.created_by (migración 0028). */
  userId?: string | null | undefined;
}

export interface CreateProductInput {
  sku?: string | undefined;
  name: string;
  brandId?: string | null | undefined;
  categoryId?: string | null | undefined;
  unitId?: string | null | undefined;
  codes?: readonly ProductCodeInput[] | undefined;
  attributes?: Readonly<Record<string, unknown>> | undefined;
  locations?: readonly LocationInput[] | undefined;
  minMargin?: string | null | undefined;
}

/** Alta en bloque (importador): sin margen propio ni atributos, una ubicación en una sucursal. */
export interface BulkProductInput {
  sku?: string | undefined;
  name: string;
  brandId: string | null;
  categoryId: string | null;
  codes: readonly ProductCodeInput[];
  location: string;
}

/** Filas por sentencia en el alta en bloque: lejos del tope de 65.535 parámetros de PostgreSQL. */
export const BULK_INSERT_ROWS = 1000;

export interface UpdateProductInput {
  name?: string | undefined;
  brandId?: string | null | undefined;
  categoryId?: string | null | undefined;
  unitId?: string | null | undefined;
  status?: ProductStatus | undefined;
  addCodes?: readonly ProductCodeInput[] | undefined;
  removeCodes?: readonly ProductCodeInput[] | undefined;
  /** Se combina con los actuales: un valor null quita el atributo. */
  attributes?: Readonly<Record<string, unknown>> | undefined;
  locations?: readonly LocationInput[] | undefined;
  /** null quita el margen propio del producto. */
  minMargin?: string | null | undefined;
  reason?: string | undefined;
}

export interface ProductRecord {
  id: string;
  sku: string;
  name: string;
  brandId: string | null;
  categoryId: string | null;
  unitId: string | null;
  status: ProductStatus;
  priceStatus: 'PRICE_PENDING' | 'SELLABLE';
  attributes: Record<string, AttributeValue>;
  codes: { type: 'INTERNAL' | EditableCodeType; code: string }[];
  locations: { branchId: string; location: string }[];
  minMargin: string | null;
  createdAt: Date;
  /** Quién dio de alta el producto; null si no hay registro (anteriores a la migración 0028). */
  createdBy: { id: string; username: string } | null;
  updatedAt: Date;
}

type Executor = Database | Transaction;

const fail = (status: number, code: string, message: string) =>
  new PublicHttpError(status, code, message);

/** Unicidad violada: SKU repetido, INTERNAL o EAN de otro producto, o el mismo código dos veces. */
function uniqueViolation(error: unknown): string | null {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const pg = cause as { code?: string; constraint?: string };
  return pg.code === '23505' ? (pg.constraint ?? '') : null;
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async create(actor: Actor, input: CreateProductInput): Promise<ProductRecord> {
    try {
      return await this.db.transaction((tx) => this.createIn(tx, actor, input));
    } catch (error) {
      throw translate(error);
    }
  }

  /**
   * Alta dentro de la transacción de quien llama (el importador aplica un lote entero en una sola).
   * Los errores de la base no se traducen aquí: los traduce quien abrió la transacción.
   */
  async createIn(
    tx: Transaction,
    actor: Actor,
    input: CreateProductInput,
    // El importador deja una sola auditoría por lote, con el conteo (docs/diseno-importador.md).
    options: { audit: boolean } = { audit: true },
  ): Promise<ProductRecord> {
    const minMargin = input.minMargin ?? null;
    if (minMargin !== null && !actor.canEditMargins) throw marginPermissionRequired();
    const organizationId = actor.organizationId;
    const categoryId = input.categoryId ?? null;
    await this.checkReferences(tx, organizationId, input);
    const attributes = await this.checkAttributes(
      tx,
      organizationId,
      input.attributes ?? {},
      categoryId,
    );
    const [row] = await tx
      .insert(product)
      .values({
        organizationId,
        sku: input.sku?.trim() ?? '',
        name: input.name.trim(),
        brandId: input.brandId ?? null,
        categoryId,
        unitId: input.unitId ?? null,
        attributes,
        createdBy: actor.userId ?? null,
      })
      .returning({ id: product.id });
    const productId = row!.id;
    await this.insertCodes(tx, organizationId, productId, input.codes ?? []);
    await this.assignLocations(tx, organizationId, productId, input.locations ?? []);
    const created = await this.load(tx, organizationId, productId);
    if (options.audit) {
      await this.audit.record(tx, {
        action: 'product.created',
        entityType: 'product',
        entityId: productId,
        after: snapshot(created),
      });
    }
    if (minMargin !== null) {
      await setMarginPolicy(
        tx,
        this.audit,
        organizationId,
        { level: 'PRODUCT', productId },
        minMargin,
      );
    }
    return { ...created, minMargin: await productMinMargin(tx, organizationId, productId) };
  }

  /**
   * Alta de muchos productos nuevos en una sucursal, dentro de la transacción de quien llama (el
   * importador, IMP-17). Hace lo mismo que createIn sin auditoría ni margen, con pocas sentencias:
   * valida marcas, categorías y atributos una vez, e inserta productos, códigos y la ubicación de
   * cada uno de a bloques. Devuelve los ids en el orden de entrada: salen de la base
   * (uuid_generate_v7) antes de insertar, así el orden no depende del RETURNING.
   */
  async createManyIn(
    tx: Transaction,
    actor: Pick<Actor, 'organizationId' | 'userId'>,
    branchId: string,
    inputs: readonly BulkProductInput[],
  ): Promise<string[]> {
    if (inputs.length === 0) return [];
    const organizationId = actor.organizationId;
    await this.checkManyReferences(tx, organizationId, inputs);
    const rules = await this.attributeRules(tx, organizationId);
    for (const categoryId of new Set(inputs.map((i) => i.categoryId))) {
      const result = validateAttributes({}, rules, categoryId);
      if (!result.ok) throw new ValidationError(result.issues);
    }
    await this.assertActiveBranch(tx, organizationId, branchId);
    const places = await this.zonesFor(
      tx,
      organizationId,
      branchId,
      inputs.map((i) => i.location),
    );

    const ids: string[] = [];
    for (let start = 0; start < inputs.length; start += BULK_INSERT_ROWS) {
      const chunk = inputs.slice(start, start + BULK_INSERT_ROWS);
      const fresh = (
        await tx.execute<{ id: string }>(
          sql`select uuid_generate_v7()::text as id from generate_series(1, ${chunk.length})`,
        )
      ).rows.map((r) => r.id);
      await tx.insert(product).values(
        chunk.map((input, i) => ({
          id: fresh[i]!,
          organizationId,
          sku: input.sku?.trim() ?? '',
          name: input.name.trim(),
          brandId: input.brandId,
          categoryId: input.categoryId,
          unitId: null,
          attributes: {},
          createdBy: actor.userId ?? null,
        })),
      );
      const codes = chunk.flatMap((input, i) =>
        input.codes.map((c) => ({
          organizationId,
          productId: fresh[i]!,
          type: c.type,
          code: c.code.trim(),
        })),
      );
      for (let c = 0; c < codes.length; c += BULK_INSERT_ROWS) {
        await tx.insert(productCode).values(codes.slice(c, c + BULK_INSERT_ROWS));
      }
      await tx.insert(productBranch).values(
        chunk.map((input, i) => ({
          organizationId,
          productId: fresh[i]!,
          branchId,
          locationId: places.get(normalizeLocation(input.location))!,
        })),
      );
      ids.push(...fresh);
    }
    return ids;
  }

  async update(actor: Actor, productId: string, input: UpdateProductInput): Promise<ProductRecord> {
    if (input.minMargin !== undefined && !actor.canEditMargins) throw marginPermissionRequired();
    const organizationId = actor.organizationId;
    try {
      return await this.db.transaction(async (tx) => {
        // Cerrojo del producto: dos ediciones a la vez quedan una después de la otra y el "antes" de
        // la auditoría es el que de verdad estaba guardado (como en el cambio de precio).
        const [locked] = await tx
          .select({ id: product.id })
          .from(product)
          .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)))
          .for('update');
        if (!locked) throw new NotFoundException();
        const before = await this.load(tx, organizationId, productId);

        await this.checkReferences(tx, organizationId, input);
        const categoryId = input.categoryId === undefined ? before.categoryId : input.categoryId;
        const merged: Record<string, unknown> = { ...before.attributes };
        for (const [key, value] of Object.entries(input.attributes ?? {})) {
          if (value === null) delete merged[key];
          else merged[key] = value;
        }
        // Se valida el conjunto final: un cambio de categoría puede volver obligatorio un atributo
        // o dejar fuera uno que ya estaba.
        const attributes = await this.checkAttributes(tx, organizationId, merged, categoryId);

        await tx
          .update(product)
          .set({
            ...(input.name === undefined ? {} : { name: input.name.trim() }),
            ...(input.brandId === undefined ? {} : { brandId: input.brandId }),
            ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
            ...(input.unitId === undefined ? {} : { unitId: input.unitId }),
            ...(input.status === undefined ? {} : { status: input.status }),
            attributes,
          })
          .where(eq(product.id, productId));
        await this.removeCodes(tx, organizationId, productId, input.removeCodes ?? []);
        await this.insertCodes(tx, organizationId, productId, input.addCodes ?? []);
        await this.assignLocations(tx, organizationId, productId, input.locations ?? []);

        const after = await this.load(tx, organizationId, productId);
        const changed = diff(snapshot(before), snapshot(after));
        if (changed) {
          const reason = input.reason?.trim() ? input.reason.trim() : null;
          await this.audit.record(tx, {
            action: 'product.updated',
            entityType: 'product',
            entityId: productId,
            before: changed.before,
            after: changed.after,
            reason,
          });
        }
        if (input.minMargin !== undefined) {
          await setMarginPolicy(
            tx,
            this.audit,
            organizationId,
            { level: 'PRODUCT', productId },
            input.minMargin,
          );
        }
        return { ...after, minMargin: await productMinMargin(tx, organizationId, productId) };
      });
    } catch (error) {
      throw translate(error);
    }
  }

  /** El producto leído dentro de la transacción de quien llama (alta en un paso). */
  getIn(tx: Transaction, organizationId: string, productId: string): Promise<ProductRecord> {
    return this.load(tx, organizationId, productId);
  }

  get(organizationId: string, productId: string): Promise<ProductRecord> {
    return this.db.transaction(async (tx) => {
      const found = await this.load(tx, organizationId, productId);
      return { ...found, minMargin: await productMinMargin(tx, organizationId, productId) };
    });
  }

  /** El producto sin su margen (lo agrega quien llama, dentro de la misma transacción). */
  protected async load(
    db: Executor,
    organizationId: string,
    productId: string,
  ): Promise<ProductRecord> {
    const [found] = await db
      .select({ product, creator: { id: appUser.id, username: appUser.username } })
      .from(product)
      .leftJoin(appUser, eq(appUser.id, product.createdBy))
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    if (!found) throw new NotFoundException();
    const row = found.product;
    const codes = await db
      .select({ type: productCode.type, code: productCode.code })
      .from(productCode)
      .where(
        and(eq(productCode.organizationId, organizationId), eq(productCode.productId, productId)),
      )
      .orderBy(asc(productCode.type), asc(productCode.normalizedCode));
    const locations = await db
      .select({ branchId: productBranch.branchId, location: location.code })
      .from(productBranch)
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .where(
        and(
          eq(productBranch.organizationId, organizationId),
          eq(productBranch.productId, productId),
        ),
      )
      .orderBy(asc(productBranch.branchId));
    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      brandId: row.brandId,
      categoryId: row.categoryId,
      unitId: row.unitId,
      status: row.status,
      priceStatus: row.priceStatus,
      attributes: row.attributes as Record<string, AttributeValue>,
      codes,
      locations,
      minMargin: null,
      createdAt: row.createdAt,
      createdBy: found.creator,
      updatedAt: row.updatedAt,
    };
  }

  /** Marca, categoría y unidad tienen que ser de la organización: si no, 422 con el campo. */
  private async checkReferences(
    tx: Transaction,
    organizationId: string,
    input: {
      brandId?: string | null | undefined;
      categoryId?: string | null | undefined;
      unitId?: string | null | undefined;
    },
  ): Promise<void> {
    const issues: ValidationIssue[] = [];
    const exists = async (table: typeof brand | typeof category | typeof unit, id: string) =>
      (
        await tx
          .select({ id: table.id })
          .from(table)
          .where(and(eq(table.id, id), eq(table.organizationId, organizationId)))
      ).length > 0;
    if (input.brandId && !(await exists(brand, input.brandId)))
      issues.push({ path: 'brandId', message: 'La marca no existe' });
    if (input.categoryId && !(await exists(category, input.categoryId)))
      issues.push({ path: 'categoryId', message: 'La categoría no existe' });
    if (input.unitId && !(await exists(unit, input.unitId)))
      issues.push({ path: 'unitId', message: 'La unidad no existe' });
    if (issues.length > 0) throw new ValidationError(issues);
  }

  private async checkAttributes(
    tx: Transaction,
    organizationId: string,
    attributes: Readonly<Record<string, unknown>>,
    categoryId: string | null,
  ): Promise<Record<string, AttributeValue>> {
    const rules = await this.attributeRules(tx, organizationId);
    const result = validateAttributes(attributes, rules, categoryId);
    if (!result.ok) throw new ValidationError(result.issues);
    return result.value;
  }

  private async attributeRules(
    tx: Transaction,
    organizationId: string,
  ): Promise<AttributeDefinitionRule[]> {
    const definitions = await tx
      .select({
        id: attributeDefinition.id,
        key: attributeDefinition.key,
        label: attributeDefinition.label,
        dataType: attributeDefinition.dataType,
        options: attributeDefinition.options,
        required: attributeDefinition.required,
      })
      .from(attributeDefinition)
      .where(eq(attributeDefinition.organizationId, organizationId));
    const links = await tx
      .select({
        attributeId: attributeDefinitionCategory.attributeDefinitionId,
        categoryId: attributeDefinitionCategory.categoryId,
      })
      .from(attributeDefinitionCategory)
      .where(eq(attributeDefinitionCategory.organizationId, organizationId));
    return definitions.map((d): AttributeDefinitionRule => ({
      key: d.key,
      label: d.label,
      dataType: d.dataType,
      options: Array.isArray(d.options) ? (d.options as string[]) : null,
      required: d.required,
      categoryIds: links.filter((l) => l.attributeId === d.id).map((l) => l.categoryId),
    }));
  }

  /** Marcas y categorías del alta en bloque: todas de la organización, o 422 con el campo. */
  private async checkManyReferences(
    tx: Transaction,
    organizationId: string,
    inputs: readonly BulkProductInput[],
  ): Promise<void> {
    const issues: ValidationIssue[] = [];
    const check = async (
      table: typeof brand | typeof category,
      ids: readonly (string | null)[],
      issue: ValidationIssue,
    ) => {
      const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
      if (wanted.length === 0) return;
      const found = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), inArray(table.id, wanted)));
      if (found.length !== wanted.length) issues.push(issue);
    };
    await check(
      brand,
      inputs.map((i) => i.brandId),
      { path: 'brandId', message: 'La marca no existe' },
    );
    await check(
      category,
      inputs.map((i) => i.categoryId),
      { path: 'categoryId', message: 'La categoría no existe' },
    );
    if (issues.length > 0) throw new ValidationError(issues);
  }

  private async assertActiveBranch(
    tx: Transaction,
    organizationId: string,
    branchId: string,
  ): Promise<void> {
    const [active] = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(
        and(
          eq(branch.organizationId, organizationId),
          eq(branch.id, branchId),
          eq(branch.active, true),
        ),
      );
    if (!active) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRANCH_NOT_FOUND',
        'La sucursal no existe o no está activa.',
      );
    }
  }

  /**
   * Zonas de la sucursal por código normalizado: crea las que falten (D-07) y rechaza la ubicación
   * virtual de tránsito, como assignLocations.
   */
  private async zonesFor(
    tx: Transaction,
    organizationId: string,
    branchId: string,
    texts: readonly string[],
  ): Promise<Map<string, string>> {
    const codes = [...new Set(texts.map(normalizeLocation))];
    if (codes.some((code) => code === '')) {
      throw new ValidationError([{ path: 'location', message: 'La ubicación es obligatoria' }]);
    }
    const places = new Map<string, string>();
    for (let start = 0; start < codes.length; start += BULK_INSERT_ROWS) {
      const slice = codes.slice(start, start + BULK_INSERT_ROWS);
      await tx
        .insert(location)
        .values(slice.map((code) => ({ organizationId, branchId, code })))
        .onConflictDoNothing();
      const found = await tx
        .select({ id: location.id, code: location.code, kind: location.kind })
        .from(location)
        .where(and(eq(location.branchId, branchId), inArray(location.code, slice)));
      for (const place of found) {
        if (place.kind !== 'ZONE') {
          throw fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'LOCATION_NOT_ZONE',
            'La ubicación virtual de tránsito no se asigna a un producto.',
          );
        }
        places.set(place.code, place.id);
      }
    }
    return places;
  }

  private async insertCodes(
    tx: Transaction,
    organizationId: string,
    productId: string,
    codes: readonly ProductCodeInput[],
  ): Promise<void> {
    if (codes.length === 0) return;
    await tx
      .insert(productCode)
      .values(codes.map((c) => ({ organizationId, productId, type: c.type, code: c.code.trim() })));
  }

  private async removeCodes(
    tx: Transaction,
    organizationId: string,
    productId: string,
    codes: readonly ProductCodeInput[],
  ): Promise<void> {
    for (const c of codes) {
      const removed = await tx
        .delete(productCode)
        .where(
          and(
            eq(productCode.organizationId, organizationId),
            eq(productCode.productId, productId),
            eq(productCode.type, c.type),
            eq(productCode.normalizedCode, sql`normalize_code(${c.code})`),
          ),
        )
        .returning({ id: productCode.id });
      if (removed.length === 0) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CODE_NOT_FOUND',
          `El producto no tiene el código ${c.type} ${c.code}.`,
        );
      }
    }
  }

  // Ubicación inicial por sucursal (D-07: una sola por producto y sucursal). Ver [SUPUESTO P-5].
  private async assignLocations(
    tx: Transaction,
    organizationId: string,
    productId: string,
    locations: readonly LocationInput[],
  ): Promise<void> {
    if (locations.length === 0) return;
    const branchIds = [...new Set(locations.map((l) => l.branchId))];
    if (branchIds.length !== locations.length) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'DUPLICATE_BRANCH',
        'Una sola ubicación por sucursal.',
      );
    }
    const active = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(
        and(
          eq(branch.organizationId, organizationId),
          inArray(branch.id, branchIds),
          eq(branch.active, true),
        ),
      );
    if (active.length !== branchIds.length) {
      throw fail(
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
        throw fail(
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
        throw fail(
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
}

export function translate(error: unknown): unknown {
  const constraint = uniqueViolation(error);
  if (constraint === null) return error;
  if (constraint === 'product_code_product_type_code_uq') {
    return new ValidationError([{ path: 'codes', message: 'El mismo código está repetido' }]);
  }
  if (constraint === 'product_org_sku_uq' || constraint === 'product_code_org_unique_types_uq') {
    return fail(
      HttpStatus.CONFLICT,
      'PRODUCT_CODE_TAKEN',
      'Ese SKU o código EAN ya pertenece a otro producto de la organización.',
    );
  }
  return error;
}

type Snapshot = Record<string, unknown>;

// Sin el margen: va en su propio evento (margin_policy.changed).
function snapshot(p: ProductRecord): Snapshot {
  return {
    sku: p.sku,
    name: p.name,
    brandId: p.brandId,
    categoryId: p.categoryId,
    unitId: p.unitId,
    status: p.status,
    attributes: p.attributes,
    codes: p.codes.map((c) => `${c.type}:${c.code}`),
    locations: p.locations.map((l) => `${l.branchId}:${l.location}`),
  };
}

/** Solo los campos que cambiaron; null si no cambió nada. */
function diff(before: Snapshot, after: Snapshot): { before: Snapshot; after: Snapshot } | null {
  const keys = Object.keys(after).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
  if (keys.length === 0) return null;
  return {
    before: Object.fromEntries(keys.map((k) => [k, before[k]])),
    after: Object.fromEntries(keys.map((k) => [k, after[k]])),
  };
}
