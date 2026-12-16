import { createHash } from 'node:crypto';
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
import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { isEntry, reversedQuantity, signedQuantity, type MovementType } from './movement-rules.js';
import {
  encodeStockPageCursor,
  type SortDirection,
  type StockPageCursor,
  type StockSort,
} from './stock-cursor.js';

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

/**
 * En qué orden se toman los cerrojos de costo: ids de producto distintos, de menor a mayor. El mismo
 * orden que el de la venta (inventory-catalog.ts) y el de PostgreSQL para uuid (bytes = texto
 * hexadecimal en minúsculas).
 */
export function lockOrder(productIds: readonly string[]): string[] {
  return [...new Set(productIds.map((id) => id.toLowerCase()))].sort();
}

/** Texto de ubicación: sin espacios sobrantes y en mayúsculas [SUPUESTO]: Z-01 y z-01 son la misma. */
export function normalizeLocation(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim().toUpperCase();
}

/**
 * Código de la ubicación virtual EN_TRÁNSITO. En minúsculas a propósito: el código de una zona
 * siempre pasa por normalizeLocation (mayúsculas), así que ninguna zona puede llamarse igual; la
 * restricción location_transit_code (migración 0030) lo exige también en la base.
 */
export const TRANSIT_LOCATION_CODE = 'en tránsito';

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

export interface StockListOptions {
  productId?: string | undefined;
  limit?: number;
  after?: StockPageCursor | null;
  q?: string | undefined;
  location?: string | undefined;
  inStock?: boolean | undefined;
  sort?: StockSort | undefined;
  dir?: SortDirection | undefined;
}

// Columna de orden de GET /stock (sobre la CTE r); el orden por producto no agrega columna.
const SORT_COLUMNS: Record<StockSort, SQL | null> = {
  product: null,
  sku: sql`r.sku`,
  branch: sql`r.branch_name`,
  location: sql`r.location`,
  quantity: sql`r.quantity`,
};

const sortKeyOf = (sort: StockSort, row: StockRow): string | null =>
  ({
    product: null,
    sku: row.sku,
    branch: row.branchName,
    location: row.location,
    quantity: row.quantity,
  })[sort];

/** Huella de los filtros de texto para el cursor: '' sin filtros (vale el cursor viejo). */
export function stockFilterPrint(filters: {
  q?: string | undefined;
  location?: string | undefined;
  inStock?: boolean | undefined;
}): string {
  const values = [filters.q ?? '', filters.location ?? '', filters.inStock ? '1' : ''];
  if (values.every((v) => v === '')) return '';
  return createHash('sha256').update(JSON.stringify(values)).digest('base64url').slice(0, 16);
}

/** Un texto del usuario dentro de LIKE: % y _ son literales. */
const escapeLike = (text: string) => text.replace(/[\\%_]/gu, (c) => `\\${c}`);

@Injectable()
export class StockService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async recordMovement(tx: Transaction, input: MovementInput): Promise<RecordedMovement> {
    const quantity = signedQuantity(input.type, input.quantity);
    await this.assertProductAndBranch(tx, input.organizationId, input.productId, input.branchId);

    // 1. Cerrojo del producto en la sucursal.
    const average = await this.lockProductBranch(
      tx,
      input.organizationId,
      input.productId,
      input.branchId,
    );

    // 2. Ubicación única.
    const entry = isEntry(quantity);
    const magnitude = quantity.replace(/^-/, '');
    const place = await this.resolveLocation(tx, input, entry, magnitude);

    // 3. Saldo.
    const stockBefore = await this.stockOf(
      tx,
      input.organizationId,
      input.productId,
      input.branchId,
    );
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
      stockAfter: await this.stockOf(tx, input.organizationId, input.productId, input.branchId),
      averageCost: costText(averageAfter),
    };
  }

  /**
   * Toma de una vez el cerrojo de costo (el de recordMovement) de varios productos en la sucursal, en
   * orden de id de producto. Lo llama quien va a mover varios productos en una transacción (compra,
   * anulación, devolución) antes del primer movimiento: con el orden fijo, dos operaciones con los
   * mismos productos en distinto orden se esperan en vez de bloquearse en cruz (H1,
   * docs/informes/guia-revision-74.md). Crea la fila de costo que falte, como recordMovement; solo
   * para productos y sucursal de la organización.
   */
  async lockProducts(
    tx: Transaction,
    organizationId: string,
    branchId: string,
    productIds: readonly string[],
  ): Promise<void> {
    const ids = lockOrder(productIds);
    if (ids.length === 0) return;
    await tx.execute(sql`
      insert into product_cost (organization_id, product_id, branch_id)
      select p.organization_id, p.id, b.id
      from product p join branch b on b.organization_id = p.organization_id and b.id = ${branchId}
      where p.organization_id = ${organizationId}
        and p.id = any(${`{${ids.join(',')}}`}::uuid[])
      order by p.id
      on conflict do nothing`);
    await tx.execute(sql`
      select 1 from product_cost
      where branch_id = ${branchId} and product_id = any(${`{${ids.join(',')}}`}::uuid[])
      order by product_id
      for update`);
  }

  /**
   * Ubicación virtual EN_TRÁNSITO de la sucursal (ADR-016): la crea el sistema la primera vez que
   * llega mercadería enviada. Una por sucursal (índice único parcial); nunca es una zona de venta.
   */
  async transitLocation(
    tx: Transaction,
    organizationId: string,
    branchId: string,
  ): Promise<{ id: string; code: string }> {
    const find = () =>
      tx
        .select({ id: location.id, code: location.code })
        .from(location)
        .where(and(eq(location.branchId, branchId), eq(location.kind, 'IN_TRANSIT')));
    const [existing] = await find();
    if (existing) return existing;
    await tx
      .insert(location)
      .values({ organizationId, branchId, code: TRANSIT_LOCATION_CODE, kind: 'IN_TRANSIT' })
      .onConflictDoNothing();
    const [created] = await find();
    if (!created) {
      // El código lo ocupa una zona con el mismo nombre: no se pisa.
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'TRANSIT_LOCATION_TAKEN',
        `La sucursal tiene una zona llamada ${TRANSIT_LOCATION_CODE}: renómbrela para poder recibir transferencias.`,
      );
    }
    return created;
  }

  /**
   * Movimiento en la ubicación EN_TRÁNSITO de la sucursal destino: entra lo enviado y sale lo
   * recibido. No toca el promedio de costo ni cuenta en el stock disponible (stockOf solo suma
   * zonas). `quantity` es la magnitud. Quien llama ya tomó el cerrojo de la transferencia.
   */
  async recordTransit(
    tx: Transaction,
    input: {
      readonly organizationId: string;
      readonly branchId: string;
      readonly productId: string;
      readonly direction: 'IN' | 'OUT';
      readonly quantity: string;
      readonly unitCost: string;
      readonly reason: string;
      readonly referenceId: string;
      readonly userId: string;
    },
  ): Promise<string> {
    const type = input.direction === 'IN' ? 'TRANSIT_IN' : 'TRANSIT_OUT';
    const quantity = signedQuantity(type, input.quantity);
    const place = await this.transitLocation(tx, input.organizationId, input.branchId);
    try {
      const [row] = await tx
        .insert(stockMovement)
        .values({
          organizationId: input.organizationId,
          branchId: input.branchId,
          productId: input.productId,
          locationId: place.id,
          type,
          quantity,
          unitCost: input.unitCost,
          reason: input.reason,
          referenceType: 'transfer',
          referenceId: input.referenceId,
          userId: input.userId,
        })
        .returning({ id: stockMovement.id });
      return row!.id;
    } catch (error) {
      if (isNegativeBalance(error)) throw insufficientStock('0', input.quantity);
      throw error;
    }
  }

  /**
   * Baja de lo que quedó en EN_TRÁNSITO sin llegar: un ajuste negativo en esa ubicación, valorado al
   * costo del envío (la pérdida). `quantity` es la magnitud. No toca el promedio ni el stock
   * disponible. Quien llama ya tomó el cerrojo de la transferencia.
   */
  async recordTransitLoss(
    tx: Transaction,
    input: {
      readonly organizationId: string;
      readonly branchId: string;
      readonly productId: string;
      readonly quantity: string;
      readonly unitCost: string;
      readonly reason: string;
      readonly referenceId: string;
      readonly userId: string;
    },
  ): Promise<string> {
    const place = await this.transitLocation(tx, input.organizationId, input.branchId);
    try {
      const [row] = await tx
        .insert(stockMovement)
        .values({
          organizationId: input.organizationId,
          branchId: input.branchId,
          productId: input.productId,
          locationId: place.id,
          type: 'ADJUSTMENT',
          quantity: `-${input.quantity}`,
          unitCost: input.unitCost,
          reason: input.reason,
          referenceType: 'transfer',
          referenceId: input.referenceId,
          userId: input.userId,
        })
        .returning({ id: stockMovement.id });
      return row!.id;
    } catch (error) {
      if (isNegativeBalance(error)) throw insufficientStock('0', input.quantity);
      throw error;
    }
  }

  /** Lo que hay en EN_TRÁNSITO de la sucursal para el producto (enviado y aún no recibido). */
  async transitOf(
    tx: Transaction | Database,
    productId: string,
    branchId: string,
  ): Promise<string> {
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${stockBalance.quantity}), 0)::text` })
      .from(stockBalance)
      .innerJoin(
        location,
        and(eq(location.id, stockBalance.locationId), eq(location.kind, 'IN_TRANSIT')),
      )
      .where(and(eq(stockBalance.productId, productId), eq(stockBalance.branchId, branchId)));
    return decimalText(row?.total ?? '0') ?? '0';
  }

  /** Zona del producto en la sucursal, si ya tiene una (D-07). */
  async zoneOf(
    tx: Transaction | Database,
    productId: string,
    branchId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ code: location.code })
      .from(productBranch)
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .where(and(eq(productBranch.productId, productId), eq(productBranch.branchId, branchId)));
    return row?.code ?? null;
  }

  /** ¿Existe ya una zona con ese código en la sucursal? (para «Ubicación nueva…»). */
  async zoneExists(tx: Transaction | Database, branchId: string, code: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: location.id })
      .from(location)
      .where(
        and(
          eq(location.branchId, branchId),
          eq(location.code, normalizeLocation(code)),
          eq(location.kind, 'ZONE'),
        ),
      );
    return row !== undefined;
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
    // H3: el cerrojo antes de mirar si ya está anulado. Dos anulaciones a la vez del mismo movimiento
    // se ordenan aquí, y la segunda ve la primera ya confirmada: 409, no el choque con
    // stock_movement_reverses_uq (500) ni un saldo insuficiente engañoso.
    await this.lockProductBranch(tx, organizationId, original.productId, original.branchId);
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
  async stockOf(
    tx: Transaction | Database,
    organizationId: string,
    productId: string,
    branchId: string,
  ): Promise<string> {
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${stockBalance.quantity}), 0)::text` })
      .from(stockBalance)
      .innerJoin(location, and(eq(location.id, stockBalance.locationId), eq(location.kind, 'ZONE')))
      .where(
        and(
          eq(stockBalance.organizationId, organizationId),
          eq(stockBalance.productId, productId),
          eq(stockBalance.branchId, branchId),
        ),
      );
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
      case 'RELOCATION':
        // La reubicación no pasa por aquí (relocate); si pasara, se valora al promedio.
        if (average === null) throw required();
        return average;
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
      case 'TRANSFER_OUT':
        // Lo que sale hacia otra sucursal se valora al promedio del origen; sin promedio no hay con
        // qué valorar la entrada del destino (CLAUDE.md §3: no hay stock sin costo).
        if (average === null) {
          throw new PublicHttpError(
            HttpStatus.CONFLICT,
            'COST_MISSING',
            'El producto tiene stock sin costo promedio en la sucursal de origen: no se puede enviar.',
          );
        }
        return average;
      case 'TRANSFER_IN':
        if (given === null) throw required();
        return given;
      case 'TRANSIT_IN':
      case 'TRANSIT_OUT':
        // Tránsito se escribe con recordTransit, no aquí.
        throw new Error(`${input.type} se registra con recordTransit`);
    }
  }

  /**
   * Costo promedio que quedaría en la sucursal tras estas entradas, sin escribir nada: la misma
   * función y el mismo saldo que usa recordMovement, línea por línea y en orden. Para la vista previa
   * de una compra.
   */
  async projectAverages(
    organizationId: string,
    branchId: string,
    entries: readonly { productId: string; quantity: string; unitCost: string }[],
  ): Promise<Map<string, string>> {
    const positions = new Map<string, { stock: string; average: string | null }>();
    const averages = new Map<string, string>();
    for (const { productId, quantity, unitCost } of entries) {
      let position = positions.get(productId);
      if (!position) {
        const [cost] = await this.db
          .select({ average: productCost.averageCost })
          .from(productCost)
          .where(
            and(
              eq(productCost.organizationId, organizationId),
              eq(productCost.productId, productId),
              eq(productCost.branchId, branchId),
            ),
          );
        position = {
          stock: await this.stockOf(this.db, organizationId, productId, branchId),
          average: decimalText(cost?.average ?? null),
        };
      }
      const average = weightedAverageCost(position, quantity, unitCost);
      positions.set(productId, { stock: addDecimals(position.stock, quantity), average });
      averages.set(productId, average);
    }
    return averages;
  }

  /** Saldo disponible fuera de una transacción (consultas). */
  availableStock(organizationId: string, productId: string, branchId: string): Promise<string> {
    return this.stockOf(this.db, organizationId, productId, branchId);
  }

  /**
   * Saldo, ubicación y costo promedio por producto y sucursal. Con producto, todas sus sucursales
   * (a lo sumo una fila por sucursal) y sin paginar. Sin producto, por páginas [SUPUESTO IC-18]: orden
   * total (nombre e id del producto, nombre e id de la sucursal) y cursor con la última fila; se pide
   * una fila de más para saber si hay otra página.
   */
  /**
   * Reubicación (D-07, CLAUDE.md §3): cambia la zona única del producto en la sucursal. Con stock,
   * deja en el kardex dos movimientos RELOCATION por la misma cantidad (salida de la zona vieja,
   * entrada en la nueva) al costo promedio vigente: el saldo de la sucursal y el promedio no
   * cambian. Sin stock, solo cambia la zona (no hay movimiento de cantidad 0). La auditoría la escribe quien
   * llama, en la misma transacción.
   */
  async relocate(
    tx: Transaction,
    input: {
      organizationId: string;
      branchId: string;
      productId: string;
      location: string;
      reason: string;
      userId: string;
    },
  ): Promise<{
    productBranchId: string;
    from: string;
    to: string;
    quantity: string;
    movementIds: string[];
  }> {
    await this.assertProductAndBranch(tx, input.organizationId, input.productId, input.branchId);
    // Cerrojo del producto en la sucursal, el mismo que toma cada movimiento (recordMovement).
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

    const [current] = await tx
      .select({ id: productBranch.id, locationId: location.id, code: location.code })
      .from(productBranch)
      .innerJoin(location, eq(location.id, productBranch.locationId))
      .where(
        and(
          eq(productBranch.productId, input.productId),
          eq(productBranch.branchId, input.branchId),
        ),
      );
    if (!current) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'LOCATION_REQUIRED',
        'El producto no tiene ubicación en esta sucursal: asígnela desde Productos.',
      );
    }
    const wanted = normalizeLocation(input.location);
    if (wanted === '') {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'LOCATION_REQUIRED',
        'Indique la zona nueva.',
      );
    }
    if (wanted === current.code) {
      throw new PublicHttpError(
        HttpStatus.CONFLICT,
        'SAME_LOCATION',
        `El producto ya está en ${current.code} en esta sucursal.`,
      );
    }
    await tx
      .insert(location)
      .values({ organizationId: input.organizationId, branchId: input.branchId, code: wanted })
      .onConflictDoNothing();
    const [target] = await tx
      .select({ id: location.id, kind: location.kind })
      .from(location)
      .where(and(eq(location.branchId, input.branchId), eq(location.code, wanted)));
    if (!target || target.kind !== 'ZONE') {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_LOCATION',
        'Esa ubicación no es una zona de la sucursal.',
      );
    }

    const [held] = await tx
      .select({ quantity: sql<string>`coalesce(sum(${stockBalance.quantity}), 0)::text` })
      .from(stockBalance)
      .where(
        and(
          eq(stockBalance.productId, input.productId),
          eq(stockBalance.branchId, input.branchId),
          eq(stockBalance.locationId, current.locationId),
        ),
      );
    const quantity = decimalText(held?.quantity ?? '0') ?? '0';
    const movementIds: string[] = [];
    if (!/^0+(\.0+)?$/.test(quantity)) {
      const unitCost = cost?.averageCost;
      if (unitCost === null || unitCost === undefined) {
        throw new PublicHttpError(
          HttpStatus.CONFLICT,
          'COST_MISSING',
          'El producto tiene stock sin costo promedio en esta sucursal: no se puede reubicar.',
        );
      }
      const common = {
        organizationId: input.organizationId,
        branchId: input.branchId,
        productId: input.productId,
        type: 'RELOCATION' as const,
        unitCost,
        reason: input.reason,
        referenceType: 'relocation',
        referenceId: null,
        reversesMovementId: null,
        userId: input.userId,
      };
      const rows = await tx
        .insert(stockMovement)
        .values([
          { ...common, locationId: current.locationId, quantity: `-${quantity}` },
          { ...common, locationId: target.id, quantity },
        ])
        .returning({ id: stockMovement.id });
      movementIds.push(...rows.map((r) => r.id));
    }
    await tx
      .update(productBranch)
      .set({ locationId: target.id })
      .where(eq(productBranch.id, current.id));
    return { productBranchId: current.id, from: current.code, to: wanted, quantity, movementIds };
  }

  /** Zonas de la sucursal con cuántos productos tienen allí su ubicación (sin EN_TRÁNSITO). */
  async listZones(
    organizationId: string,
    branchId: string,
  ): Promise<{ code: string; products: number }[]> {
    const result = await this.db.execute<{ code: string; products: number }>(sql`
      select l.code, count(pb.id)::int as products
      from location l
      left join product_branch pb on pb.location_id = l.id
      where l.organization_id = ${organizationId} and l.branch_id = ${branchId}
        and l.kind = 'ZONE'
      group by l.code
      order by l.code
      limit 2000`);
    return result.rows;
  }

  async listStock(
    organizationId: string,
    branchIds: readonly string[],
    options: StockListOptions = {},
  ): Promise<{ items: StockRow[]; nextCursor: string | null }> {
    if (branchIds.length === 0) return { items: [], nextCursor: null };
    const { productId, after } = options;
    const sort = options.sort ?? 'product';
    const dir = options.dir ?? 'asc';
    const filter = stockFilterPrint(options);
    const limit = productId ? PRODUCT_ROWS_MAX : (options.limit ?? STOCK_PAGE_DEFAULT);

    const where: SQL[] = [
      sql`pb.organization_id = ${organizationId}`,
      // Redundante con pb, pero deja al planificador recorrer product por (organization_id, name, id).
      sql`p.organization_id = ${organizationId}`,
      sql`pb.branch_id in (${sql.join(
        branchIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    ];
    if (productId) where.push(sql`pb.product_id = ${productId}`);
    if (options.q) {
      // Cada palabra en el nombre, o el texto entero dentro de algún código (SKU, OEM, proveedor…).
      const words = options.q.split(/\s+/u).filter(Boolean);
      const inName = sql.join(
        words.map(
          (w) => sql`p.name_search like '%' || lower(immutable_unaccent(${escapeLike(w)})) || '%'`,
        ),
        sql` and `,
      );
      where.push(sql`((${inName}) or exists (
        select 1 from product_code c
        where c.organization_id = pb.organization_id and c.product_id = pb.product_id
          and normalize_code(${options.q}) <> ''
          and c.normalized_code like '%' || normalize_code(${options.q}) || '%'))`);
    }
    if (options.location) {
      where.push(sql`l.code like ${escapeLike(normalizeLocation(options.location))} || '%'`);
    }

    const key = SORT_COLUMNS[sort];
    // Orden total: la columna elegida y después producto y sucursal, todo en la misma dirección.
    const tuple = key
      ? sql`(${key}, r.product_name, r.product_id, r.branch_name, r.branch_id)`
      : sql`(r.product_name, r.product_id, r.branch_name, r.branch_id)`;
    let page = sql``;
    if (!productId && after) {
      const { row } = after;
      const keyValue = key
        ? sort === 'quantity'
          ? sql`${after.key}::numeric, `
          : sql`${after.key}, `
        : sql``;
      const value = sql`(${keyValue}${row.productName}, ${row.productId}::uuid, ${row.branchName}, ${row.branchId}::uuid)`;
      page = dir === 'asc' ? sql`and ${tuple} > ${value}` : sql`and ${tuple} < ${value}`;
    }
    const direction = dir === 'asc' ? sql`asc` : sql`desc`;
    const order = sql.join(
      [
        ...(key ? [key] : []),
        sql`r.product_name`,
        sql`r.product_id`,
        sql`r.branch_name`,
        sql`r.branch_id`,
      ].map((column) => sql`${column} ${direction}`),
      sql`, `,
    );

    // Saldo de la zona: se calcula solo para lo que hace falta (ver abajo).
    const quantityOf = sql`coalesce((select sum(sb.quantity) from stock_balance sb
                 join location zl on zl.id = sb.location_id and zl.kind = 'ZONE'
                 where sb.product_id = pb.product_id and sb.branch_id = pb.branch_id), 0)`;
    type Raw = {
      product_id: string;
      product_name: string;
      sku: string;
      branch_id: string;
      branch_name: string;
      location: string;
      quantity: string;
      average_cost: string | null;
    };
    const from = sql`from product_branch pb
        join product p on p.id = pb.product_id
        join branch b on b.id = pb.branch_id
        join location l on l.id = pb.location_id`;
    let result;
    if (sort === 'quantity') {
      // Ordenar por saldo exige calcularlo para todas las filas del filtro.
      result = await this.db.execute<Raw>(sql`
      with r as (
        select pb.product_id, p.name as product_name, p.sku, pb.branch_id, b.name as branch_name,
               l.code as location, pc.average_cost, ${quantityOf} as quantity
        ${from}
        left join product_cost pc on pc.product_id = pb.product_id and pc.branch_id = pb.branch_id
        where ${sql.join(where, sql` and `)}
      )
      select r.product_id, r.product_name, r.sku, r.branch_id, r.branch_name, r.location,
             r.quantity::text as quantity, r.average_cost::text as average_cost
      from r
      where true ${options.inStock ? sql`and r.quantity > 0` : sql``} ${page}
      order by ${order}
      limit ${limit + 1}`);
    } else {
      // Camino rápido: primero se elige la página (filtro, cursor, orden y límite sobre las columnas
      // baratas) y solo después se calcula el saldo y se une el costo de esas filas. Con el orden por
      // producto, una cota redundante sobre (nombre, id) deja usar el índice (organization_id, name, id);
      // la comparación de filas entre tablas distintas no puede usarlo por sí sola.
      const cols = {
        name: sql`p.name`,
        productId: sql`p.id`,
        branchName: sql`b.name`,
        branchId: sql`pb.branch_id`,
      };
      const keyColumn = { sku: sql`p.sku`, branch: sql`b.name`, location: sql`l.code` } as Record<
        string,
        SQL
      >;
      const k = keyColumn[sort];
      const rowTuple = k
        ? sql`(${k}, ${cols.name}, ${cols.productId}, ${cols.branchName}, ${cols.branchId})`
        : sql`(${cols.name}, ${cols.productId}, ${cols.branchName}, ${cols.branchId})`;
      const cursor: SQL[] = [];
      if (!productId && after) {
        const { row } = after;
        const value = sql`(${k ? sql`${after.key}, ` : sql``}${row.productName}, ${row.productId}::uuid, ${row.branchName}, ${row.branchId}::uuid)`;
        cursor.push(dir === 'asc' ? sql`${rowTuple} > ${value}` : sql`${rowTuple} < ${value}`);
        if (!k) {
          const bound = sql`(${cols.name}, ${cols.productId}) ${dir === 'asc' ? sql`>=` : sql`<=`} (${row.productName}, ${row.productId}::uuid)`;
          cursor.push(bound);
        }
      }
      const fastOrder = sql.join(
        [...(k ? [k] : []), cols.name, cols.productId, cols.branchName, cols.branchId].map(
          (column) => sql`${column} ${direction}`,
        ),
        sql`, `,
      );
      const stocked = options.inStock ? sql`and ${quantityOf} > 0` : sql``;
      result = await this.db.execute<Raw>(sql`
      with page as (
        select pb.product_id, p.name as product_name, p.sku, pb.branch_id, b.name as branch_name,
               l.code as location
        ${from}
        where ${sql.join([...where, ...cursor], sql` and `)} ${stocked}
        order by ${fastOrder}
        limit ${limit + 1}
      )
      select r.product_id, r.product_name, r.sku, r.branch_id, r.branch_name, r.location,
             (select coalesce(sum(sb.quantity), 0)
                from stock_balance sb join location zl on zl.id = sb.location_id and zl.kind = 'ZONE'
               where sb.product_id = r.product_id and sb.branch_id = r.branch_id)::text as quantity,
             pc.average_cost::text as average_cost
      from page r
      left join product_cost pc on pc.product_id = r.product_id and pc.branch_id = r.branch_id
      order by ${order}`);
    }
    const rows = result.rows;
    const more = rows.length > limit;
    const items = rows.slice(0, limit).map((r) => ({
      productId: r.product_id,
      productName: r.product_name,
      sku: r.sku,
      branchId: r.branch_id,
      branchName: r.branch_name,
      location: r.location,
      quantity: decimalText(r.quantity)!,
      averageCost: costText(r.average_cost),
    }));
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        !productId && more && last
          ? encodeStockPageCursor({
              sort,
              dir,
              filter,
              key: sortKeyOf(sort, last),
              row: {
                productName: last.productName,
                productId: last.productId,
                branchName: last.branchName,
                branchId: last.branchId,
              },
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

  async activeBranches(
    organizationId: string,
  ): Promise<{ id: string; name: string; isCentral: boolean }[]> {
    return this.db
      .select({ id: branch.id, name: branch.name, isCentral: branch.isCentral })
      .from(branch)
      .where(and(eq(branch.organizationId, organizationId), eq(branch.active, true)))
      .orderBy(asc(branch.name));
  }

  /**
   * Cerrojo del producto en la sucursal: la fila de product_cost, creada si falta. Lo toman todos los
   * movimientos; devuelve el promedio vigente (null si el producto no tiene costo en la sucursal).
   */
  private async lockProductBranch(
    tx: Transaction,
    organizationId: string,
    productId: string,
    branchId: string,
  ): Promise<string | null> {
    await tx
      .insert(productCost)
      .values({ organizationId, productId, branchId })
      .onConflictDoNothing();
    const [cost] = await tx
      .select({ averageCost: productCost.averageCost })
      .from(productCost)
      .where(and(eq(productCost.productId, productId), eq(productCost.branchId, branchId)))
      .for('update');
    return cost?.averageCost ?? null;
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
      .select({ id: location.id, code: location.code, kind: location.kind })
      .from(location)
      .where(and(eq(location.branchId, input.branchId), eq(location.code, wanted)));
    if (place!.kind !== 'ZONE') {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_LOCATION',
        'Esa ubicación no es una zona de la sucursal.',
      );
    }
    await tx.insert(productBranch).values({
      organizationId: input.organizationId,
      productId: input.productId,
      branchId: input.branchId,
      locationId: place!.id,
    });
    return place!;
  }
}
