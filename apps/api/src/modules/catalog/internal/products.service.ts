import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  attributeDefinition,
  attributeDefinitionCategory,
  brand,
  category,
  type Database,
  product,
  productCode,
  type Transaction,
  unit,
} from '@sisrep/db';
import { and, asc, eq, ne } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import {
  PublicHttpError,
  ValidationError,
  type ValidationIssue,
} from '../../../infra/http/index.js';
import {
  type AttributeDefinitionRule,
  type AttributeValue,
  validateAttributes,
} from './attributes.js';

// Alta y edición de productos (ADR-027 §1, §2, §6 y §7). El producto nunca se borra: se descontinúa.
//
// [SUPUESTO P-1] El SKU se fija al dar de alta (informado o generado `SIS-0000001` por la base) y no
// se edita: el código INTERNAL que lo hace buscable lo crea un trigger solo al insertar.
// [SUPUESTO P-2] En la edición, `codes` reemplaza la lista completa de códigos no internos (OEM,
// proveedor, EAN, otro); si no viene, los códigos quedan como estaban.

export type EditableCodeType = 'OEM' | 'SUPPLIER' | 'EAN' | 'OTHER';
export type ProductStatus = 'ACTIVE' | 'DISCONTINUED';

export interface ProductCodeInput {
  type: EditableCodeType;
  code: string;
}

export interface CreateProductInput {
  organizationId: string;
  sku?: string | undefined;
  name: string;
  brandId?: string | null | undefined;
  categoryId?: string | null | undefined;
  unitId?: string | null | undefined;
  codes?: readonly ProductCodeInput[] | undefined;
  attributes?: Readonly<Record<string, unknown>> | undefined;
}

export interface UpdateProductInput {
  organizationId: string;
  productId: string;
  name?: string | undefined;
  brandId?: string | null | undefined;
  categoryId?: string | null | undefined;
  unitId?: string | null | undefined;
  status?: ProductStatus | undefined;
  codes?: readonly ProductCodeInput[] | undefined;
  /** Se combina con los actuales: un valor null quita el atributo. */
  attributes?: Readonly<Record<string, unknown>> | undefined;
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
  createdAt: Date;
  updatedAt: Date;
}

type Executor = Database | Transaction;

const codeTaken = () =>
  new PublicHttpError(
    409,
    'PRODUCT_CODE_TAKEN',
    'Ese SKU o código EAN ya pertenece a otro producto de la organización.',
  );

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

  async create(input: CreateProductInput): Promise<ProductRecord> {
    try {
      return await this.db.transaction(async (tx) => {
        const categoryId = input.categoryId ?? null;
        await this.checkReferences(tx, input.organizationId, input);
        const attributes = await this.checkAttributes(
          tx,
          input.organizationId,
          input.attributes ?? {},
          categoryId,
        );
        const [row] = await tx
          .insert(product)
          .values({
            organizationId: input.organizationId,
            sku: input.sku?.trim() ?? '',
            name: input.name.trim(),
            brandId: input.brandId ?? null,
            categoryId,
            unitId: input.unitId ?? null,
            attributes,
          })
          .returning({ id: product.id });
        await this.insertCodes(tx, input.organizationId, row!.id, input.codes ?? []);
        const created = await this.load(tx, input.organizationId, row!.id);
        await this.audit.record(tx, {
          action: 'product.created',
          entityType: 'product',
          entityId: created.id,
          after: snapshot(created),
        });
        return created;
      });
    } catch (error) {
      throw translate(error);
    }
  }

  async update(input: UpdateProductInput): Promise<ProductRecord> {
    try {
      return await this.db.transaction(async (tx) => {
        // Cerrojo del producto: dos ediciones a la vez quedan una después de la otra y el "antes" de
        // la auditoría es el que de verdad estaba guardado (como en el cambio de precio).
        const [locked] = await tx
          .select({ id: product.id })
          .from(product)
          .where(
            and(eq(product.id, input.productId), eq(product.organizationId, input.organizationId)),
          )
          .for('update');
        if (!locked) throw new NotFoundException();
        const before = await this.load(tx, input.organizationId, input.productId);

        await this.checkReferences(tx, input.organizationId, input);
        const categoryId = input.categoryId === undefined ? before.categoryId : input.categoryId;
        const merged: Record<string, unknown> = { ...before.attributes };
        for (const [key, value] of Object.entries(input.attributes ?? {})) {
          if (value === null) delete merged[key];
          else merged[key] = value;
        }
        // Se valida el conjunto final: un cambio de categoría puede volver obligatorio un atributo
        // o dejar fuera uno que ya estaba.
        const attributes = await this.checkAttributes(tx, input.organizationId, merged, categoryId);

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
          .where(eq(product.id, input.productId));
        if (input.codes !== undefined) {
          await tx
            .delete(productCode)
            .where(
              and(
                eq(productCode.organizationId, input.organizationId),
                eq(productCode.productId, input.productId),
                ne(productCode.type, 'INTERNAL'),
              ),
            );
          await this.insertCodes(tx, input.organizationId, input.productId, input.codes);
        }

        const after = await this.load(tx, input.organizationId, input.productId);
        const changed = diff(snapshot(before), snapshot(after));
        if (changed) {
          const reason = input.reason?.trim() ? input.reason.trim() : null;
          await this.audit.record(tx, {
            action: 'product.updated',
            entityType: 'product',
            entityId: after.id,
            before: changed.before,
            after: changed.after,
            reason,
          });
        }
        return after;
      });
    } catch (error) {
      throw translate(error);
    }
  }

  async get(organizationId: string, productId: string): Promise<ProductRecord> {
    return this.load(this.db, organizationId, productId);
  }

  private async load(
    db: Executor,
    organizationId: string,
    productId: string,
  ): Promise<ProductRecord> {
    const [row] = await db
      .select()
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    if (!row) throw new NotFoundException();
    const codes = await db
      .select({ type: productCode.type, code: productCode.code })
      .from(productCode)
      .where(
        and(eq(productCode.organizationId, organizationId), eq(productCode.productId, productId)),
      )
      .orderBy(asc(productCode.type), asc(productCode.normalizedCode));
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
      createdAt: row.createdAt,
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
    const rules = definitions.map((d): AttributeDefinitionRule => ({
      key: d.key,
      label: d.label,
      dataType: d.dataType,
      options: Array.isArray(d.options) ? (d.options as string[]) : null,
      required: d.required,
      categoryIds: links.filter((l) => l.attributeId === d.id).map((l) => l.categoryId),
    }));
    const result = validateAttributes(attributes, rules, categoryId);
    if (!result.ok) throw new ValidationError(result.issues);
    return result.value;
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
}

function translate(error: unknown): unknown {
  const constraint = uniqueViolation(error);
  if (constraint === null) return error;
  if (constraint === 'product_code_product_type_code_uq') {
    return new ValidationError([{ path: 'codes', message: 'El mismo código está repetido' }]);
  }
  return codeTaken();
}

type Snapshot = Record<string, unknown>;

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
