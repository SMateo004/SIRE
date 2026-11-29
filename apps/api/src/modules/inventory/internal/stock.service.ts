import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  branch,
  costHistory,
  location,
  product,
  productBranch,
  productCost,
  stockBalance,
  stockMovement,
  type Database,
  type Transaction,
} from '@sisrep/db';
import {
  addDecimals,
  averageAfterReversal,
  formatDecimal,
  UNIT_COST_DECIMALS,
  weightedAverageCost,
} from '@sisrep/shared';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { isEntry, reversedQuantity, signedQuantity, type MovementType } from './movement-rules.js';
import { encodeStockCursor, type StockCursor } from './stock-cursor.js';

/** Filas de GET /stock por página sin producto [SUPUESTO IC-18]. */
export const STOCK_PAGE_DEFAULT = 100;
export const STOCK_PAGE_MAX = 200;
// Con producto: una fila por sucursal; el tope solo protege de datos inesperados.
const PRODUCT_ROWS_MAX = 500;

export interface StockRow {
  productId: string;
  productName: string;
  sku: string;
  branchId: string;
  branchName: string;
  location: string;
  quantity: string;
  averageCost: string | null;
}

// Kardex (HITO "Inventario y compras"). Todo movimiento pasa por recordMovement, dentro de la
// transacción de quien lo pide (compra, ajuste, venta futura):
// 1. Bloquea la fila de costo del producto en la sucursal (SELECT … FOR UPDATE): los movimientos de
//    un mismo producto y sucursal se hacen de a uno.
// 2. Resuelve la ubicación única (ADR-016): sin ubicación no se da de alta stock.
// 3. Comprueba el saldo antes de una salida. La restricción stock_balance_not_negative de la base es
//    la segunda barrera, por si algo escribe sin pasar por aquí.
// 4. Inserta el movimiento (el trigger actualiza el saldo) y, en una entrada con costo, recalcula el
//    promedio ponderado y deja el historial.

export interface MovementInput {
  readonly organizationId: string;
  readonly branchId: string;
  readonly productId: string;
  readonly type: MovementType;
  /** Magnitud en compras, ventas y devoluciones; con signo en ajustes. */
  readonly quantity: string;
  /** Costo de una entrada. En salidas se usa el promedio vigente. */
  readonly unitCost?: string | null;
  /** Texto de la ubicación. Obligatorio si el producto todavía no tiene ubicación en la sucursal. */
  readonly location?: string | null;
  readonly reason: string;
  readonly referenceType?: string | null;
  readonly referenceId?: string | null;
  readonly reversesMovementId?: string | null;
  readonly userId: string;
}

/** Stock inicial en bloque (importador): productos sin historia en la sucursal, una entrada cada uno. */
export interface InitialStockInput {
  readonly organizationId: string;
  readonly branchId: string;
  readonly userId: string;
  readonly reason: string;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
  readonly items: readonly {
    readonly productId: string;
    readonly quantity: string;
    readonly unitCost: string;
    /** Tiene que ser la ubicación que el producto ya tiene en la sucursal. */
    readonly location: string;
  }[];
}

/** Filas por sentencia del stock inicial en bloque: lejos del tope de parámetros de PostgreSQL. */
export const INITIAL_STOCK_ROWS = 1000;

export interface RecordedMovement {
  readonly movementId: string;
  readonly quantity: string;
  readonly unitCost: string;
  readonly locationId: string;
  readonly locationCode: string;
  readonly stockAfter: string;
  readonly averageCost: string | null;
}

/** Texto de ubicación: sin espacios sobrantes y en mayúsculas [SUPUESTO]: Z-01 y z-01 son la misma. */
export function normalizeLocation(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim().toUpperCase();
}

export const insufficientStock = (available: string, requested: string) =>
  new PublicHttpError(
    HttpStatus.CONFLICT,
    'INSUFFICIENT_STOCK',
    `No hay stock suficiente: hay ${available} y se pidieron ${requested}.`,
  );

const notNewProduct = () =>
  new PublicHttpError(
    HttpStatus.CONFLICT,
    'INITIAL_STOCK_NOT_NEW',
    'El stock inicial en bloque es solo para productos sin historia en la sucursal.',
  );

const isNegativeBalance = (error: unknown): boolean => {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const pg = cause as { code?: string; constraint?: string };
  return pg.code === '23514' && pg.constraint === 'stock_balance_not_negative';
};

// Cantidades sin ceros sobrantes (son enteras en el piloto); costos con 4 decimales (ADR-004 y Q-5).
const decimalText = (value: string | null): string | null =>
  value === null ? null : value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const costText = (value: string | null): string | null =>
  value === null ? null : formatDecimal(value, UNIT_COST_DECIMALS);

@Injectable()
export class StockService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async recordMovement(tx: Transaction, input: MovementInput): Promise<RecordedMovement> {
    const quantity = signedQuantity(input.type, input.quantity);
    await this.assertProductAndBranch(tx, input.organizationId, input.productId, input.branchId);

    // 1. Cerrojo del producto en la sucursal.
    await tx
      .insert(productCost)
      .values({
        organizationId: input.organizationId,
        productId: input.productId,
        branchId: input.branchId,
      })
      .onConflictDoNothing();
    const [cost] = await tx
      .select({ averageCost: productCost.averageCost })
      .from(productCost)
      .where(
        and(eq(productCost.productId, input.productId), eq(productCost.branchId, input.branchId)),
      )
      .for('update');
    const average = cost?.averageCost ?? null;

    // 2. Ubicación única.
    const entry = isEntry(quantity);
    const magnitude = quantity.replace(/^-/, '');
    const place = await this.resolveLocation(tx, input, entry, magnitude);

    // 3. Saldo.
    const stockBefore = await this.stockOf(tx, input.productId, input.branchId);
    if (!entry && addDecimals(stockBefore, quantity).startsWith('-')) {
      throw insufficientStock(stockBefore, magnitude);
    }

    const unitCost = this.movementCost(input, entry, average);

    // Anular una entrada retira la cantidad a su costo original [SUPUESTO IC-11]. Si el promedio
    // resultante fuera negativo no hay un valor válido: se rechaza antes de escribir nada.
    const reversesEntry = input.type === 'CANCELLATION' && !entry;
    const averageAfterCancel = reversesEntry
      ? averageAfterReversal(
          { stock: stockBefore, average: decimalText(average) },
          magnitude,
          unitCost,
        )
      : average;
    if (reversesEntry && averageAfterCancel === null && average !== null) {
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'COST_REVERSAL_IMPOSSIBLE',
        'No se puede anular: parte de esa entrada ya salió valorada a un promedio menor y el costo ' +
          'promedio quedaría negativo. Registre un ajuste.',
      );
    }

    // 4. Movimiento, saldo (trigger) y promedio.
    let movementId: string;
    try {
      const [row] = await tx
        .insert(stockMovement)
        .values({
          organizationId: input.organizationId,
          branchId: input.branchId,
          productId: input.productId,
          locationId: place.id,
          type: input.type,
          quantity,
          unitCost,
          reason: input.reason,
          referenceType: input.referenceType ?? null,
          referenceId: input.referenceId ?? null,
          reversesMovementId: input.reversesMovementId ?? null,
          userId: input.userId,
        })
        .returning({ id: stockMovement.id });
      movementId = row!.id;
    } catch (error) {
      if (isNegativeBalance(error)) throw insufficientStock(stockBefore, magnitude);
      throw error;
    }

    let averageAfter = average;
    if (entry || reversesEntry) {
      averageAfter = entry
        ? weightedAverageCost(
            { stock: stockBefore, average: decimalText(average) },
            magnitude,
            unitCost,
          )
        : averageAfterCancel;
    }
    // Sin promedio previo no hay nada que recalcular (una anulación de entrada siempre lo tiene).
    if ((entry || reversesEntry) && averageAfter !== null) {
      await tx
        .update(productCost)
        .set({ averageCost: averageAfter })
        .where(
          and(eq(productCost.productId, input.productId), eq(productCost.branchId, input.branchId)),
        );
      await tx.insert(costHistory).values({
        organizationId: input.organizationId,
        productId: input.productId,
        branchId: input.branchId,
        movementId,
        previousAverage: average,
        newAverage: averageAfter,
        // En la anulación de una entrada, la cantidad va en negativo: es lo que se retira.
        quantityIn: entry ? magnitude : quantity,
        unitCostIn: unitCost,
        stockBefore,
      });
    }

    return {
      movementId,
      quantity,
      unitCost: costText(unitCost)!,
      locationId: place.id,
      locationCode: place.code,
      stockAfter: await this.stockOf(tx, input.productId, input.branchId),
      averageCost: costText(averageAfter),
    };
  }

  /**
   * Stock inicial de muchos productos nuevos en una sucursal, en pocas sentencias (IMP-17). Deja lo
   * mismo que recordMovement con INITIAL_STOCK sobre un producto sin historia: la fila de costo con
   * el costo de la entrada como promedio, el movimiento (el trigger lleva el saldo) y el historial
   * de costo con saldo anterior 0. Por eso solo acepta productos sin fila de costo ni movimientos en
   * la sucursal: con historia, el promedio ponderado y el cerrojo se resuelven de a uno.
   * El cerrojo de recordMovement se toma igual: la fila de costo se inserta aquí, y la inserción
   * bloquea a cualquier otra transacción que quiera la misma fila hasta el commit.
   */
  async recordInitialStock(
    tx: Transaction,
    input: InitialStockInput,
  ): Promise<{ movements: number; units: string }> {
    const items = input.items;
    if (items.length === 0) return { movements: 0, units: '0' };
    for (const item of items) {
      if (!isEntry(item.quantity) || /^0*(\.0*)?$/.test(item.quantity)) {
        throw new PublicHttpError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INVALID_QUANTITY',
          'El stock inicial tiene que ser una cantidad mayor que 0.',
        );
      }
    }
    const [active] = await tx
      .select({ active: branch.active })
      .from(branch)
      .where(and(eq(branch.id, input.branchId), eq(branch.organizationId, input.organizationId)));
    if (!active) throw new NotFoundException();
    if (!active.active) {
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'BRANCH_INACTIVE',
        'La sucursal no está activa.',
      );
    }

    let units = '0';
    for (let start = 0; start < items.length; start += INITIAL_STOCK_ROWS) {
      const chunk = items.slice(start, start + INITIAL_STOCK_ROWS);
      const ids = chunk.map((i) => i.productId);
      // Ubicación asignada de cada producto (de la organización) en la sucursal.
      const placed = await tx
        .select({ productId: productBranch.productId, id: location.id, code: location.code })
        .from(productBranch)
        .innerJoin(location, eq(location.id, productBranch.locationId))
        .innerJoin(
          product,
          and(
            eq(product.id, productBranch.productId),
            eq(product.organizationId, input.organizationId),
          ),
        )
        .where(
          and(eq(productBranch.branchId, input.branchId), inArray(productBranch.productId, ids)),
        );
      const placeOf = new Map(placed.map((p) => [p.productId, p]));
      for (const item of chunk) {
        const place = placeOf.get(item.productId);
        if (!place) {
          throw new PublicHttpError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'LOCATION_REQUIRED',
            'El producto no tiene ubicación en esta sucursal: indíquela para dar de alta stock.',
          );
        }
        if (normalizeLocation(item.location) !== place.code) {
          throw new PublicHttpError(
            HttpStatus.CONFLICT,
            'LOCATION_MISMATCH',
            `El producto ya está en ${place.code} en esta sucursal. Cambiar de ubicación es una ` +
              'reubicación, no se hace al dar de alta stock.',
          );
        }
      }
      // Sin historia en la sucursal: todo movimiento (recordMovement) crea antes la fila de costo,
      // así que si ya hay una, o el mismo producto viene dos veces, la inserción la saltea y se
      // rechaza. La fila nueva es además el cerrojo de recordMovement hasta el commit.
      const averages = chunk.map((item) =>
        weightedAverageCost({ stock: '0', average: null }, item.quantity, item.unitCost),
      );
      const costRows = await tx
        .insert(productCost)
        .values(
          chunk.map((item, i) => ({
            organizationId: input.organizationId,
            productId: item.productId,
            branchId: input.branchId,
            averageCost: averages[i]!,
          })),
        )
        .onConflictDoNothing()
        .returning({ productId: productCost.productId });
      if (costRows.length !== chunk.length) throw notNewProduct();

      const movements = await tx
        .insert(stockMovement)
        .values(
          chunk.map((item) => ({
            organizationId: input.organizationId,
            branchId: input.branchId,
            productId: item.productId,
            locationId: placeOf.get(item.productId)!.id,
            type: 'INITIAL_STOCK' as const,
            quantity: item.quantity,
            unitCost: item.unitCost,
            reason: input.reason,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
            reversesMovementId: null,
            userId: input.userId,
          })),
        )
        .returning({ id: stockMovement.id, productId: stockMovement.productId });
      const movementOf = new Map(movements.map((m) => [m.productId, m.id]));
      await tx.insert(costHistory).values(
        chunk.map((item, i) => ({
          organizationId: input.organizationId,
          productId: item.productId,
          branchId: input.branchId,
          movementId: movementOf.get(item.productId)!,
          previousAverage: null,
          newAverage: averages[i]!,
          quantityIn: item.quantity,
          unitCostIn: item.unitCost,
          stockBefore: '0',
        })),
      );
      for (const item of chunk) units = addDecimals(units, item.quantity);
    }
    return { movements: items.length, units };
  }

  /**
   * Anula un movimiento con el inverso, al mismo costo [SUPUESTO IC-11]. Anular una salida la vuelve
   * a valorar como entrada (promedio ponderado); anular una entrada la retira a su costo original
   * (averageAfterReversal), o se rechaza si el promedio quedaría negativo.
   */
  async cancelMovement(
    tx: Transaction,
    organizationId: string,
    movementId: string,
    reason: string,
    userId: string,
  ): Promise<RecordedMovement> {
    const [original] = await tx
      .select()
      .from(stockMovement)
      .where(
        and(eq(stockMovement.id, movementId), eq(stockMovement.organizationId, organizationId)),
      );
    if (!original) throw new NotFoundException();
    if (original.type === 'CANCELLATION') {
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'CANNOT_CANCEL_CANCELLATION',
        'Una anulación no se anula: registre un ajuste.',
      );
    }
    const [already] = await tx
      .select({ id: stockMovement.id })
      .from(stockMovement)
      .where(eq(stockMovement.reversesMovementId, movementId));
    if (already) {
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'ALREADY_CANCELLED',
        'El movimiento ya está anulado.',
      );
    }
    return this.recordMovement(tx, {
      organizationId,
      branchId: original.branchId,
      productId: original.productId,
      type: 'CANCELLATION',
      quantity: reversedQuantity(decimalText(original.quantity)!),
      unitCost: original.unitCost,
      reason,
      referenceType: 'stock_movement',
      referenceId: original.id,
      reversesMovementId: original.id,
      userId,
    });
  }

  /**
   * Saldo disponible del producto en la sucursal: sus filas de saldo en zonas. Lo que esté en una
   * ubicación IN_TRANSIT (transferencias, ADR-016) no está disponible.
   */
  async stockOf(tx: Transaction | Database, productId: string, branchId: string): Promise<string> {
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${stockBalance.quantity}), 0)::text` })
      .from(stockBalance)
      .innerJoin(location, and(eq(location.id, stockBalance.locationId), eq(location.kind, 'ZONE')))
      .where(and(eq(stockBalance.productId, productId), eq(stockBalance.branchId, branchId)));
    return decimalText(row?.total ?? '0') ?? '0';
  }

  /**
   * Con qué costo se valora el movimiento. Quien llama solo elige el costo donde corresponde:
   * - Compra: el costo real de la compra (obligatorio).
   * - Anulación: el del movimiento original. Devolución: el que indique la venta, o el promedio.
   * - Ajuste: el promedio vigente. Solo la primera entrada de un producto sin costo en la sucursal
   *   lleva un costo propio (CLAUDE.md §3: no se carga stock sin costo).
   * - Salida de venta: siempre el promedio.
   */
  private movementCost(input: MovementInput, entry: boolean, average: string | null): string {
    const given = input.unitCost ?? null;
    const notAllowed = () =>
      new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'COST_NOT_ALLOWED',
        'El producto ya tiene costo promedio en esta sucursal: el ajuste se valora con ese costo.',
      );
    const required = () =>
      new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'COST_REQUIRED',
        'El producto no tiene costo en esta sucursal: indique el costo unitario de la entrada.',
      );
    switch (input.type) {
      case 'PURCHASE_ENTRY':
      case 'INITIAL_STOCK':
      case 'CANCELLATION':
        if (given === null) throw required();
        return given;
      case 'RETURN':
        if (given !== null) return given;
        if (average === null) throw required();
        return average;
      case 'ADJUSTMENT':
        if (!entry) {
          if (given !== null) throw notAllowed();
          return average ?? '0';
        }
        if (average !== null) {
          if (given !== null) throw notAllowed();
          return average;
        }
        if (given === null) throw required();
        return given;
      case 'SALE_EXIT':
        return average ?? '0';
    }
  }

  /** Saldo disponible fuera de una transacción (consultas). */
  availableStock(productId: string, branchId: string): Promise<string> {
    return this.stockOf(this.db, productId, branchId);
  }

  /**
   * Saldo, ubicación y costo promedio por producto y sucursal. Con producto, todas sus sucursales
   * (a lo sumo una fila por sucursal) y sin paginar. Sin producto, por páginas [SUPUESTO IC-18]: orden
   * total (nombre e id del producto, nombre e id de la sucursal) y cursor con la última fila; se pide
   * una fila de más para saber si hay otra página.
   */
  async listStock(
    organizationId: string,
    branchIds: readonly string[],
    options: { productId?: string | undefined; limit?: number; after?: StockCursor | null } = {},
  ): Promise<{ items: StockRow[]; nextCursor: string | null }> {
    if (branchIds.length === 0) return { items: [], nextCursor: null };
    const { productId, after } = options;
    const limit = productId ? PRODUCT_ROWS_MAX : (options.limit ?? STOCK_PAGE_DEFAULT);
    const rows = await this.db
      .select({
        productId: productBranch.productId,
        productName: product.name,
        sku: product.sku,
        branchId: productBranch.branchId,
        branchName: branch.name,
        location: location.code,
        quantity: sql<string>`coalesce((select sum(sb.quantity) from stock_balance sb
          join location l on l.id = sb.location_id and l.kind = 'ZONE'
          where sb.product_id = ${productBranch.productId} and sb.branch_id = ${productBranch.branchId}), 0)::text`,
        averageCost: productCost.averageCost,
      })
      .from(productBranch)
      .innerJoin(product, eq(product.id, productBranch.productId))
      .innerJoin(branch, eq(branch.id, productBranch.branchId))
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .leftJoin(
        productCost,
        and(
          eq(productCost.productId, productBranch.productId),
          eq(productCost.branchId, productBranch.branchId),
        ),
      )
      .where(
        and(
          eq(productBranch.organizationId, organizationId),
          inArray(productBranch.branchId, [...branchIds]),
          productId ? eq(productBranch.productId, productId) : undefined,
          !productId && after
            ? sql`(${product.name}, ${product.id}, ${branch.name}, ${branch.id}) > (${after.productName}, ${after.productId}::uuid, ${after.branchName}, ${after.branchId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(asc(product.name), asc(product.id), asc(branch.name), asc(branch.id))
      .limit(limit + 1);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => ({
        ...r,
        quantity: decimalText(r.quantity)!,
        averageCost: costText(r.averageCost),
      })),
      nextCursor:
        !productId && more && last
          ? encodeStockCursor({
              productName: last.productName,
              productId: last.productId,
              branchName: last.branchName,
              branchId: last.branchId,
            })
          : null,
    };
  }

  /** Movimientos del producto en la sucursal, del más nuevo al más viejo. */
  async kardex(organizationId: string, productId: string, branchId: string, limit = 200) {
    const rows = await this.db
      .select({
        id: stockMovement.id,
        type: stockMovement.type,
        quantity: stockMovement.quantity,
        unitCost: stockMovement.unitCost,
        location: location.code,
        reason: stockMovement.reason,
        referenceType: stockMovement.referenceType,
        referenceId: stockMovement.referenceId,
        reversesMovementId: stockMovement.reversesMovementId,
        userId: stockMovement.userId,
        createdAt: stockMovement.createdAt,
      })
      .from(stockMovement)
      .innerJoin(location, eq(location.id, stockMovement.locationId))
      .where(
        and(
          eq(stockMovement.organizationId, organizationId),
          eq(stockMovement.productId, productId),
          eq(stockMovement.branchId, branchId),
        ),
      )
      .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
      .limit(limit);
    return rows.map((r) => ({
      ...r,
      quantity: decimalText(r.quantity)!,
      unitCost: costText(r.unitCost)!,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async productExists(organizationId: string, productId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    return Boolean(row);
  }

  /** Sucursales activas de la organización. Ninguna consulta asume que hay una sola. */
  /**
   * Stock de varios productos en las sucursales dadas, con su ubicación y su costo promedio: una
   * sola lectura para una página del buscador (docs/rendimiento-buscador.md, condición 2).
   */
  async stockOfProducts(
    organizationId: string,
    productIds: readonly string[],
    branchIds: readonly string[],
  ): Promise<Omit<StockRow, 'productName' | 'sku'>[]> {
    if (productIds.length === 0 || branchIds.length === 0) return [];
    const rows = await this.db
      .select({
        productId: productBranch.productId,
        branchId: productBranch.branchId,
        branchName: branch.name,
        location: location.code,
        quantity: sql<string>`coalesce((select sum(sb.quantity) from stock_balance sb
          join location l on l.id = sb.location_id and l.kind = 'ZONE'
          where sb.product_id = ${productBranch.productId} and sb.branch_id = ${productBranch.branchId}), 0)::text`,
        averageCost: productCost.averageCost,
      })
      .from(productBranch)
      .innerJoin(branch, eq(branch.id, productBranch.branchId))
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .leftJoin(
        productCost,
        and(
          eq(productCost.productId, productBranch.productId),
          eq(productCost.branchId, productBranch.branchId),
        ),
      )
      .where(
        and(
          eq(productBranch.organizationId, organizationId),
          inArray(productBranch.productId, [...productIds]),
          inArray(productBranch.branchId, [...branchIds]),
        ),
      )
      .orderBy(asc(branch.name), asc(branch.id));
    return rows.map((r) => ({
      ...r,
      quantity: decimalText(r.quantity)!,
      averageCost: costText(r.averageCost),
    }));
  }

  async activeBranches(organizationId: string): Promise<{ id: string; name: string }[]> {
    return this.db
      .select({ id: branch.id, name: branch.name })
      .from(branch)
      .where(and(eq(branch.organizationId, organizationId), eq(branch.active, true)))
      .orderBy(asc(branch.name));
  }

  private async assertProductAndBranch(
    tx: Transaction,
    organizationId: string,
    productId: string,
    branchId: string,
  ): Promise<void> {
    const [found] = await tx
      .select({ productId: product.id, branchActive: branch.active })
      .from(product)
      .innerJoin(branch, and(eq(branch.id, branchId), eq(branch.organizationId, organizationId)))
      .where(and(eq(product.id, productId), eq(product.organizationId, organizationId)));
    if (!found) throw new NotFoundException();
    if (!found.branchActive) {
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'BRANCH_INACTIVE',
        'La sucursal no está activa.',
      );
    }
  }

  private async resolveLocation(
    tx: Transaction,
    input: MovementInput,
    entering: boolean,
    magnitude: string,
  ): Promise<{ id: string; code: string }> {
    const wanted = input.location ? normalizeLocation(input.location) : null;
    const [current] = await tx
      .select({ id: location.id, code: location.code })
      .from(productBranch)
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .where(
        and(
          eq(productBranch.productId, input.productId),
          eq(productBranch.branchId, input.branchId),
        ),
      );
    if (current) {
      if (wanted !== null && wanted !== current.code) {
        throw new PublicHttpError(
          HttpStatus.CONFLICT,
          'LOCATION_MISMATCH',
          `El producto ya está en ${current.code} en esta sucursal. Cambiar de ubicación es una ` +
            'reubicación, no se hace al dar de alta stock.',
        );
      }
      return current;
    }
    // Sin ubicación no hay stock: una salida no tiene de dónde salir.
    if (!entering) throw insufficientStock('0', magnitude);
    if (wanted === null || wanted === '') {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'LOCATION_REQUIRED',
        'El producto no tiene ubicación en esta sucursal: indíquela para dar de alta stock.',
      );
    }
    await tx
      .insert(location)
      .values({ organizationId: input.organizationId, branchId: input.branchId, code: wanted })
      .onConflictDoNothing();
    const [place] = await tx
      .select({ id: location.id, code: location.code })
      .from(location)
      .where(and(eq(location.branchId, input.branchId), eq(location.code, wanted)));
    await tx.insert(productBranch).values({
      organizationId: input.organizationId,
      productId: input.productId,
      branchId: input.branchId,
      locationId: place!.id,
    });
    return place!;
  }
}
