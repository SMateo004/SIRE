import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  appUser,
  branch,
  location,
  product,
  transfer,
  transferDifference,
  transferItem,
  type Database,
  type Transaction,
} from '@sisrep/db';
import { addDecimals, formatDecimal, type PermissionKey, UNIT_COST_DECIMALS } from '@sisrep/shared';
import { and, asc, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { PermissionService, type PermissionSubject } from '../../access/index.js';
import { normalizeLocation, StockService } from '../../inventory/index.js';
import type {
  cancelBody,
  listQuery,
  receiveBody,
  requestBody,
  resolveBody,
  sendBody,
  transferView,
} from './schemas.js';

type View = z.infer<typeof transferView>;
type ListQuery = z.infer<typeof listQuery>;

export interface Actor {
  readonly account: PermissionSubject & { id: string; organizationId: string };
}

const fail = (status: HttpStatus, code: string, message: string) =>
  new PublicHttpError(status, code, message);

const wrongState = (status: string, action: string) =>
  fail(
    HttpStatus.CONFLICT,
    'TRANSFER_INVALID_STATE',
    `No se puede ${action}: la transferencia está ${STATE_TEXT[status] ?? status}.`,
  );

const STATE_TEXT: Record<string, string> = {
  REQUESTED: 'solicitada',
  SENT: 'enviada',
  RECEIVED: 'recibida',
  PARTIALLY_RECEIVED: 'recibida con diferencia',
  CANCELLED: 'cancelada',
};

const isZero = (value: string) => /^0+(\.0+)?$/.test(value);
const lt0 = (a: string, b: string) => addDecimals(a, `-${b}`).startsWith('-');
const minus = (a: string, b: string) => addDecimals(a, `-${b}`);
const costOf = (value: string | null) =>
  value === null ? null : formatDecimal(value, UNIT_COST_DECIMALS);
const plain = (value: string | null) =>
  value === null ? null : value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

// Transferencias (OLEADA 2). Una sola máquina de estados:
//   SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; SOLICITADA → CANCELADA.
// Enviar saca del origen (TRANSFER_OUT, al costo promedio del origen) y deja lo mismo en
// EN_TRÁNSITO del destino (TRANSIT_IN): ahí no es vendible ni cuenta en ninguna sucursal. Recibir
// saca lo recibido de EN_TRÁNSITO (TRANSIT_OUT) y lo da de entrada en la zona del destino
// (TRANSFER_IN) con el costo del envío: el promedio del destino lo recalcula la misma función que en
// una compra. Lo que no llega se queda en EN_TRÁNSITO como diferencia pendiente, con su motivo.
// Cerrojos, siempre en este orden: la fila de la transferencia, y los productos de la sucursal
// (StockService.lockProducts, por id de producto). Cada operación es una sola transacción.
@Injectable()
export class TransferService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly stock: StockService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
  ) {}

  async request(actor: Actor, body: z.infer<typeof requestBody>): Promise<View> {
    if (body.originBranchId === body.destinationBranchId) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'TRANSFER_SAME_BRANCH',
        'El origen y el destino tienen que ser sucursales distintas.',
      );
    }
    // Se pide para la sucursal que recibe.
    await this.permissions.requireInBranch(
      actor,
      'transferencia.solicitar',
      body.destinationBranchId,
    );
    const organizationId = actor.account.organizationId;
    const productIds = body.items.map((i) => i.productId);
    if (new Set(productIds).size !== productIds.length) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'TRANSFER_DUPLICATE_PRODUCT',
        'Un producto aparece dos veces: sume las cantidades en una sola línea.',
      );
    }
    const id = await this.db.transaction(async (tx) => {
      const branches = await tx
        .select({ id: branch.id, active: branch.active })
        .from(branch)
        .where(
          and(
            eq(branch.organizationId, organizationId),
            inArray(branch.id, [body.originBranchId, body.destinationBranchId]),
          ),
        );
      if (branches.length !== 2) throw new NotFoundException();
      if (branches.some((b) => !b.active)) {
        throw fail(HttpStatus.CONFLICT, 'BRANCH_INACTIVE', 'Una de las sucursales no está activa.');
      }
      const found = await tx
        .select({ id: product.id, status: product.status })
        .from(product)
        .where(and(eq(product.organizationId, organizationId), inArray(product.id, productIds)));
      if (found.length !== productIds.length) throw new NotFoundException();
      const [created] = await tx
        .insert(transfer)
        .values({
          organizationId,
          originBranchId: body.originBranchId,
          destinationBranchId: body.destinationBranchId,
          note: body.note ?? null,
          requestedBy: actor.account.id,
        })
        .returning({ id: transfer.id, number: transfer.number });
      await tx.insert(transferItem).values(
        body.items.map((item, index) => ({
          organizationId,
          transferId: created!.id,
          lineNumber: index + 1,
          productId: item.productId,
          quantityRequested: item.quantity,
          destinationBranchId: body.destinationBranchId,
        })),
      );
      await this.audit.record(tx, {
        action: 'transfer.requested',
        entityType: 'transfer',
        entityId: created!.id,
        after: {
          number: created!.number,
          originBranchId: body.originBranchId,
          destinationBranchId: body.destinationBranchId,
          items: body.items,
        },
        branchId: body.destinationBranchId,
      });
      return created!.id;
    });
    return this.get(actor, id);
  }

  async send(actor: Actor, id: string, body: z.infer<typeof sendBody>): Promise<View> {
    const organizationId = actor.account.organizationId;
    await this.db.transaction(async (tx) => {
      const header = await this.lockHeader(tx, organizationId, id);
      await this.permissions.requireInBranch(actor, 'transferencia.enviar', header.originBranchId);
      if (header.status !== 'REQUESTED') throw wrongState(header.status, 'enviar');

      const items = await tx
        .select()
        .from(transferItem)
        .where(eq(transferItem.transferId, id))
        .orderBy(asc(transferItem.lineNumber));
      const sendQuantity = new Map(items.map((i) => [i.id, i.quantityRequested]));
      for (const given of body.items ?? []) {
        const line = items.find((i) => i.id === given.itemId);
        if (!line) {
          throw fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'TRANSFER_ITEM_UNKNOWN',
            'Una línea no pertenece a esta transferencia.',
          );
        }
        if (lt0(line.quantityRequested, given.quantity)) {
          throw fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'SENT_EXCEEDS_REQUESTED',
            'No se puede enviar más de lo que se pidió: pida una transferencia nueva por la diferencia.',
          );
        }
        sendQuantity.set(line.id, given.quantity);
      }

      // Cerrojos de los productos del origen, en orden de id, antes del primer movimiento.
      await this.stock.lockProducts(
        tx,
        organizationId,
        header.originBranchId,
        items.map((i) => i.productId),
      );
      const reason = `Transferencia T-${String(header.number).padStart(4, '0')} enviada`;
      const sentLines: { productId: string; quantity: string }[] = [];
      // Los movimientos también van en orden de producto.
      const ordered = [...items].sort((a, b) => (a.productId < b.productId ? -1 : 1));
      for (const line of ordered) {
        const quantity = sendQuantity.get(line.id)!;
        const out = await this.stock.recordMovement(tx, {
          organizationId,
          branchId: header.originBranchId,
          productId: line.productId,
          type: 'TRANSFER_OUT',
          quantity,
          reason,
          referenceType: 'transfer',
          referenceId: id,
          userId: actor.account.id,
        });
        const transitId = await this.stock.recordTransit(tx, {
          organizationId,
          branchId: header.destinationBranchId,
          productId: line.productId,
          direction: 'IN',
          quantity,
          unitCost: out.unitCost,
          reason,
          referenceId: id,
          userId: actor.account.id,
        });
        await tx
          .update(transferItem)
          .set({
            quantitySent: quantity,
            unitCost: out.unitCost,
            sendOutMovementId: out.movementId,
            sendTransitMovementId: transitId,
          })
          .where(eq(transferItem.id, line.id));
        sentLines.push({ productId: line.productId, quantity });
      }
      await tx
        .update(transfer)
        .set({ status: 'SENT', sentBy: actor.account.id, sentAt: sql`now()` })
        .where(eq(transfer.id, id));
      await this.audit.record(tx, {
        action: 'transfer.sent',
        entityType: 'transfer',
        entityId: id,
        before: { status: 'REQUESTED' },
        after: { status: 'SENT', items: sentLines },
        branchId: header.originBranchId,
      });
    });
    return this.get(actor, id);
  }

  async receive(actor: Actor, id: string, body: z.infer<typeof receiveBody>): Promise<View> {
    const organizationId = actor.account.organizationId;
    await this.db.transaction(async (tx) => {
      const header = await this.lockHeader(tx, organizationId, id);
      await this.permissions.requireInBranch(
        actor,
        'transferencia.recibir',
        header.destinationBranchId,
      );
      if (header.status !== 'SENT') throw wrongState(header.status, 'recibir');

      const items = await tx
        .select()
        .from(transferItem)
        .where(eq(transferItem.transferId, id))
        .orderBy(asc(transferItem.lineNumber));
      const given = new Map(body.items.map((i) => [i.itemId, i]));
      if (given.size !== body.items.length || items.some((i) => !given.has(i.id))) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TRANSFER_ITEMS_INCOMPLETE',
          'Indique la cantidad recibida de cada línea, también las que no llegaron (0).',
        );
      }
      if (body.items.some((i) => !items.some((l) => l.id === i.itemId))) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TRANSFER_ITEM_UNKNOWN',
          'Una línea no pertenece a esta transferencia.',
        );
      }

      // Validaciones antes de escribir: lo que la pantalla bloquea, la API lo rechaza.
      for (const line of items) {
        const input = given.get(line.id)!;
        const sent = line.quantitySent!;
        if (lt0(sent, input.quantity)) {
          throw fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'RECEIVED_EXCEEDS_SENT',
            'No se puede recibir más de lo enviado: un sobrante no se da de alta aquí.',
          );
        }
        if (!isZero(minus(sent, input.quantity)) && !input.differenceReason) {
          throw fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'DIFFERENCE_REASON_REQUIRED',
            'Llegó menos de lo enviado: indique el motivo de la diferencia.',
          );
        }
        if (!isZero(input.quantity)) {
          const zone = await this.stock.zoneOf(tx, line.productId, header.destinationBranchId);
          if (zone === null && !input.location) {
            throw fail(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'LOCATION_REQUIRED',
              'El producto no tiene ubicación en esta sucursal: elíjala o cree una nueva.',
            );
          }
          if (
            zone === null &&
            input.location &&
            input.newLocation !== true &&
            !(await this.stock.zoneExists(tx, header.destinationBranchId, input.location))
          ) {
            throw fail(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'LOCATION_UNKNOWN',
              `La ubicación ${normalizeLocation(input.location)} no existe en la sucursal: elija «Ubicación nueva…» para crearla.`,
            );
          }
        }
      }

      const received = items.filter((i) => !isZero(given.get(i.id)!.quantity));
      await this.stock.lockProducts(
        tx,
        organizationId,
        header.destinationBranchId,
        received.map((i) => i.productId),
      );
      const reason = `Transferencia T-${String(header.number).padStart(4, '0')} recibida`;
      let pending = false;
      const ordered = [...items].sort((a, b) => (a.productId < b.productId ? -1 : 1));
      for (const line of ordered) {
        const input = given.get(line.id)!;
        const sent = line.quantitySent!;
        const difference = minus(sent, input.quantity);
        if (!isZero(difference)) pending = true;
        let transitOut: string | null = null;
        let entry: string | null = null;
        let locationId: string | null = null;
        if (!isZero(input.quantity)) {
          transitOut = await this.stock.recordTransit(tx, {
            organizationId,
            branchId: header.destinationBranchId,
            productId: line.productId,
            direction: 'OUT',
            quantity: input.quantity,
            unitCost: line.unitCost!,
            reason,
            referenceId: id,
            userId: actor.account.id,
          });
          const moved = await this.stock.recordMovement(tx, {
            organizationId,
            branchId: header.destinationBranchId,
            productId: line.productId,
            type: 'TRANSFER_IN',
            quantity: input.quantity,
            unitCost: line.unitCost,
            location: input.location ?? null,
            reason,
            referenceType: 'transfer',
            referenceId: id,
            userId: actor.account.id,
          });
          entry = moved.movementId;
          locationId = moved.locationId;
        }
        await tx
          .update(transferItem)
          .set({
            quantityReceived: input.quantity,
            differenceReason: isZero(difference) ? null : (input.differenceReason ?? null),
            destinationLocationId: locationId,
            receiveTransitMovementId: transitOut,
            receiveInMovementId: entry,
          })
          .where(eq(transferItem.id, line.id));
      }
      await tx
        .update(transfer)
        .set({
          status: pending ? 'PARTIALLY_RECEIVED' : 'RECEIVED',
          receivedBy: actor.account.id,
          receivedAt: sql`now()`,
        })
        .where(eq(transfer.id, id));
      await this.audit.record(tx, {
        action: 'transfer.received',
        entityType: 'transfer',
        entityId: id,
        before: { status: 'SENT' },
        after: {
          status: pending ? 'PARTIALLY_RECEIVED' : 'RECEIVED',
          items: items.map((l) => {
            const input = given.get(l.id)!;
            return {
              productId: l.productId,
              sent: l.quantitySent,
              received: input.quantity,
              difference: minus(l.quantitySent!, input.quantity),
              differenceReason: input.differenceReason ?? null,
            };
          }),
        },
        branchId: header.destinationBranchId,
      });
    });
    return this.get(actor, id);
  }

  async cancel(actor: Actor, id: string, body: z.infer<typeof cancelBody>): Promise<View> {
    const organizationId = actor.account.organizationId;
    await this.db.transaction(async (tx) => {
      const header = await this.lockHeader(tx, organizationId, id);
      // Cancela quien puede en cualquiera de las dos sucursales.
      const allowed =
        (await this.permissions.has(
          actor.account,
          'transferencia.cancelar',
          header.originBranchId,
        )) ||
        (await this.permissions.has(
          actor.account,
          'transferencia.cancelar',
          header.destinationBranchId,
        ));
      if (!allowed) throw new NotFoundException();
      if (header.status !== 'REQUESTED') throw wrongState(header.status, 'cancelar');
      await tx
        .update(transfer)
        .set({
          status: 'CANCELLED',
          cancelledBy: actor.account.id,
          cancelledAt: sql`now()`,
          cancelReason: body.reason,
        })
        .where(eq(transfer.id, id));
      await this.audit.record(tx, {
        action: 'transfer.cancelled',
        entityType: 'transfer',
        entityId: id,
        before: { status: 'REQUESTED' },
        after: { status: 'CANCELLED' },
        reason: body.reason,
        branchId: header.destinationBranchId,
      });
    });
    return this.get(actor, id);
  }

  /**
   * Resuelve (parte de) la diferencia de una línea: reponer al origen, dar de baja o reclamar. El
   * faltante está en EN_TRÁNSITO del destino; reponer y dar de baja lo sacan de ahí con su movimiento
   * en el kardex, reclamar solo deja la nota y la diferencia sigue pendiente. Cerrojos en el mismo
   * orden que enviar: la transferencia y luego los productos.
   */
  async resolveDifference(
    actor: Actor,
    id: string,
    body: z.infer<typeof resolveBody>,
  ): Promise<View> {
    const organizationId = actor.account.organizationId;
    await this.db.transaction(async (tx) => {
      const header = await this.lockHeader(tx, organizationId, id);
      // Quien no ve la transferencia no sabe que existe (404); quien la ve pero no puede resolver,
      // también 404 por sucursal (ADR-006 §4).
      await this.permissions.requireInBranch(
        actor,
        'transferencia.resolver',
        header.destinationBranchId,
      );
      if (body.action === 'REPLENISH') {
        await this.permissions.requireInBranch(
          actor,
          'transferencia.resolver',
          header.originBranchId,
        );
      }
      if (body.action === 'WRITE_OFF') {
        await this.permissions.requireInBranch(actor, 'stock.ajustar', header.destinationBranchId);
      }
      if (header.status !== 'PARTIALLY_RECEIVED') {
        throw wrongState(header.status, 'resolver la diferencia');
      }
      const [line] = await tx
        .select()
        .from(transferItem)
        .where(and(eq(transferItem.id, body.itemId), eq(transferItem.transferId, id)))
        .for('update');
      if (!line) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TRANSFER_ITEM_UNKNOWN',
          'Una línea no pertenece a esta transferencia.',
        );
      }
      const pending = await this.pendingOf(tx, line.id, line.quantitySent, line.quantityReceived);
      if (isZero(pending)) {
        throw fail(
          HttpStatus.CONFLICT,
          'NO_PENDING_DIFFERENCE',
          'Esa línea no tiene diferencia pendiente.',
        );
      }
      if (lt0(pending, body.quantity)) {
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'RESOLVE_EXCEEDS_PENDING',
          `Solo quedan ${plain(pending)} pendientes en esa línea.`,
        );
      }
      const number = `T-${String(header.number).padStart(4, '0')}`;
      const unitCost = line.unitCost!;
      let transitMovementId: string | null = null;
      let originMovementId: string | null = null;
      let lossValue: string | null = null;
      let action:
        | 'transfer.difference_replenished'
        | 'transfer.difference_written_off'
        | 'transfer.difference_claimed';

      if (body.action === 'CLAIM') {
        action = 'transfer.difference_claimed';
      } else if (body.action === 'REPLENISH') {
        action = 'transfer.difference_replenished';
        const reason = `${number}: faltante repuesto al origen (${body.reason})`;
        // Cerrojo de costo del producto en el origen, antes del primer movimiento.
        await this.stock.lockProducts(tx, organizationId, header.originBranchId, [line.productId]);
        transitMovementId = await this.stock.recordTransit(tx, {
          organizationId,
          branchId: header.destinationBranchId,
          productId: line.productId,
          direction: 'OUT',
          quantity: body.quantity,
          unitCost,
          reason,
          referenceId: id,
          userId: actor.account.id,
        });
        const entry = await this.stock.recordMovement(tx, {
          organizationId,
          branchId: header.originBranchId,
          productId: line.productId,
          type: 'TRANSFER_IN',
          quantity: body.quantity,
          unitCost,
          location: null,
          reason,
          referenceType: 'transfer',
          referenceId: id,
          userId: actor.account.id,
        });
        originMovementId = entry.movementId;
      } else {
        action = 'transfer.difference_written_off';
        lossValue = multiply(body.quantity, unitCost);
        transitMovementId = await this.stock.recordTransitLoss(tx, {
          organizationId,
          branchId: header.destinationBranchId,
          productId: line.productId,
          quantity: body.quantity,
          unitCost,
          reason: `${number}: faltante dado de baja (${body.reason})`,
          referenceId: id,
          userId: actor.account.id,
        });
      }

      const [saved] = await tx
        .insert(transferDifference)
        .values({
          organizationId,
          transferId: id,
          transferItemId: line.id,
          action: body.action,
          quantity: body.quantity,
          reason: body.reason,
          unitCost: body.action === 'CLAIM' ? null : unitCost,
          lossValue,
          transitMovementId,
          originMovementId,
          createdBy: actor.account.id,
        })
        .returning({ id: transferDifference.id });
      const stillPending = body.action === 'CLAIM' ? pending : minus(pending, body.quantity);
      // Sin costos en la auditoría: solo cantidades, motivo y los movimientos que dejó.
      await this.audit.record(tx, {
        action,
        entityType: 'transfer',
        entityId: id,
        before: { productId: line.productId, pending },
        after: {
          resolutionId: saved!.id,
          productId: line.productId,
          action: body.action,
          quantity: body.quantity,
          pending: stillPending,
          movementIds: [transitMovementId, originMovementId].filter((m) => m !== null),
        },
        reason: body.reason,
        branchId: body.action === 'REPLENISH' ? header.originBranchId : header.destinationBranchId,
      });
    });
    return this.get(actor, id);
  }

  /** Enviado − recibido − reposiciones − bajas de una línea (los reclamos no cuentan). */
  private async pendingOf(
    tx: Transaction,
    itemId: string,
    sent: string | null,
    received: string | null,
  ): Promise<string> {
    if (sent === null || received === null) return '0';
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${transferDifference.quantity}), 0)::text` })
      .from(transferDifference)
      .where(
        and(
          eq(transferDifference.transferItemId, itemId),
          sql`${transferDifference.action} <> 'CLAIM'`,
        ),
      );
    return minus(minus(sent, received), row?.total ?? '0');
  }

  async get(actor: Actor, id: string): Promise<View> {
    const visible = await this.visibleBranches(actor);
    const [row] = await this.db
      .select({ id: transfer.id })
      .from(transfer)
      .where(
        and(
          eq(transfer.organizationId, actor.account.organizationId),
          eq(transfer.id, id),
          this.visibleFilter(visible),
        ),
      );
    if (!row) throw new NotFoundException();
    const [view] = await this.views(actor, [id]);
    return view!;
  }

  async list(
    actor: Actor,
    query: ListQuery,
  ): Promise<{
    items: (Omit<View, 'items'> & { itemCount: number })[];
    nextBefore: number | null;
  }> {
    const visible = await this.visibleBranches(actor);
    const limit = query.limit ?? 50;
    const where: (SQL | undefined)[] = [
      eq(transfer.organizationId, actor.account.organizationId),
      this.visibleFilter(visible),
    ];
    if (query.status) where.push(eq(transfer.status, query.status));
    if (query.branchId) {
      where.push(
        query.direction === 'in'
          ? eq(transfer.destinationBranchId, query.branchId)
          : query.direction === 'out'
            ? eq(transfer.originBranchId, query.branchId)
            : or(
                eq(transfer.destinationBranchId, query.branchId),
                eq(transfer.originBranchId, query.branchId),
              ),
      );
    }
    if (query.pendingDifference !== undefined) {
      // Con diferencia pendiente = alguna línea con enviado − recibido − reposiciones − bajas > 0.
      const pending = sql`exists (
        select 1 from transfer_item ti
        where ti.transfer_id = ${transfer.id}
          and ti.quantity_sent - ti.quantity_received - coalesce((
            select sum(d.quantity) from transfer_difference d
            where d.transfer_item_id = ti.id and d.action <> 'CLAIM'), 0) > 0)`;
      where.push(query.pendingDifference ? pending : sql`not ${pending}`);
    }
    if (query.before !== undefined) where.push(lt(transfer.number, query.before));
    const rows = await this.db
      .select({ id: transfer.id, number: transfer.number })
      .from(transfer)
      .where(and(...where))
      .orderBy(desc(transfer.number))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const views = await this.views(
      actor,
      page.map((r) => r.id),
    );
    return {
      items: views.map(({ items, ...rest }) => ({ ...rest, itemCount: items.length })),
      nextBefore: rows.length > limit ? page[page.length - 1]!.number : null,
    };
  }

  // --- internos ---------------------------------------------------------------------------------

  /** Cerrojo de la fila de la transferencia (primero de todos) y sus sucursales. */
  private async lockHeader(tx: Transaction, organizationId: string, id: string) {
    const [header] = await tx
      .select({
        id: transfer.id,
        number: transfer.number,
        status: transfer.status,
        originBranchId: transfer.originBranchId,
        destinationBranchId: transfer.destinationBranchId,
      })
      .from(transfer)
      .where(and(eq(transfer.organizationId, organizationId), eq(transfer.id, id)))
      .for('update');
    if (!header) throw new NotFoundException();
    return header;
  }

  /** Sucursales donde el usuario ve transferencias (transferencia.ver). */
  private async visibleBranches(actor: Actor): Promise<string[]> {
    const all = await this.db
      .select({ id: branch.id })
      .from(branch)
      .where(eq(branch.organizationId, actor.account.organizationId));
    const visible: string[] = [];
    for (const b of all) {
      if (await this.permissions.has(actor.account, 'transferencia.ver', b.id)) visible.push(b.id);
    }
    return visible;
  }

  private visibleFilter(visible: readonly string[]): SQL {
    if (visible.length === 0) return sql`false`;
    return or(
      inArray(transfer.originBranchId, [...visible]),
      inArray(transfer.destinationBranchId, [...visible]),
    )!;
  }

  private async views(actor: Actor, ids: readonly string[]): Promise<View[]> {
    if (ids.length === 0) return [];
    const organizationId = actor.account.organizationId;
    const headers = await this.db.execute<{
      id: string;
      number: number;
      status: View['status'];
      origin_branch_id: string;
      origin_name: string;
      destination_branch_id: string;
      destination_name: string;
      note: string | null;
      requested_at: Date;
      requested_by: string;
      sent_at: Date | null;
      sent_by: string | null;
      received_at: Date | null;
      received_by: string | null;
      cancelled_at: Date | null;
      cancelled_by: string | null;
      cancel_reason: string | null;
    }>(sql`
      select t.id, t.number, t.status, t.origin_branch_id, o.name as origin_name,
             t.destination_branch_id, d.name as destination_name, t.note,
             t.requested_at, ru.full_name as requested_by,
             t.sent_at, su.full_name as sent_by,
             t.received_at, cu.full_name as received_by,
             t.cancelled_at, xu.full_name as cancelled_by, t.cancel_reason
      from transfer t
      join branch o on o.id = t.origin_branch_id
      join branch d on d.id = t.destination_branch_id
      join app_user ru on ru.id = t.requested_by
      left join app_user su on su.id = t.sent_by
      left join app_user cu on cu.id = t.received_by
      left join app_user xu on xu.id = t.cancelled_by
      where t.organization_id = ${organizationId}
        and t.id = any(${`{${ids.join(',')}}`}::uuid[])
      order by t.number desc`);
    const lines = await this.db
      .select({
        item: transferItem,
        sku: product.sku,
        name: product.name,
        zone: location.code,
      })
      .from(transferItem)
      .innerJoin(product, eq(product.id, transferItem.productId))
      .leftJoin(location, eq(location.id, transferItem.destinationLocationId))
      .where(inArray(transferItem.transferId, [...ids]))
      .orderBy(asc(transferItem.transferId), asc(transferItem.lineNumber));

    const resolutionRows = await this.db
      .select({
        id: transferDifference.id,
        itemId: transferDifference.transferItemId,
        action: transferDifference.action,
        quantity: transferDifference.quantity,
        reason: transferDifference.reason,
        lossValue: transferDifference.lossValue,
        at: transferDifference.createdAt,
        byName: appUser.fullName,
      })
      .from(transferDifference)
      .innerJoin(appUser, eq(appUser.id, transferDifference.createdBy))
      .where(inArray(transferDifference.transferId, [...ids]))
      .orderBy(asc(transferDifference.createdAt), asc(transferDifference.id));

    const result: View[] = [];
    for (const h of headers.rows) {
      const mine = lines.filter((l) => l.item.transferId === h.id);
      let total: string | null = null;
      let anyPending = false;
      const items = mine.map(({ item, sku, name, zone }) => {
        const resolutions = resolutionRows.filter((r) => r.itemId === item.id);
        const resolved = resolutions
          .filter((r) => r.action !== 'CLAIM')
          .reduce((sum, r) => addDecimals(sum, r.quantity), '0');
        const pendingDifference =
          item.quantitySent !== null && item.quantityReceived !== null
            ? minus(minus(item.quantitySent, item.quantityReceived), resolved)
            : null;
        if (pendingDifference !== null && !isZero(pendingDifference)) anyPending = true;
        const lineCost =
          item.unitCost !== null && item.quantitySent !== null
            ? formatDecimal(multiply(item.quantitySent, item.unitCost), UNIT_COST_DECIMALS)
            : null;
        if (lineCost !== null) total = total === null ? lineCost : addDecimals(total, lineCost);
        return {
          id: item.id,
          lineNumber: item.lineNumber,
          productId: item.productId,
          sku,
          name,
          quantityRequested: plain(item.quantityRequested)!,
          quantitySent: plain(item.quantitySent),
          quantityReceived: plain(item.quantityReceived),
          difference:
            item.quantitySent !== null && item.quantityReceived !== null
              ? plain(minus(item.quantitySent, item.quantityReceived))
              : null,
          differenceReason: item.differenceReason,
          pendingDifference: plain(pendingDifference),
          resolutions: resolutions.map((r) => ({
            id: r.id,
            action: r.action,
            quantity: plain(r.quantity)!,
            reason: r.reason,
            byName: r.byName,
            at: new Date(r.at).toISOString(),
            lossValue: costOf(r.lossValue),
          })),
          destinationLocation: zone,
          unitCost: costOf(item.unitCost),
          lineCost,
        };
      });
      const can = (key: PermissionKey, branchId: string) =>
        this.permissions.has(actor.account, key, branchId);
      const requested = h.status === 'REQUESTED';
      const canSend = requested && (await can('transferencia.enviar', h.origin_branch_id));
      const canReceive =
        h.status === 'SENT' && (await can('transferencia.recibir', h.destination_branch_id));
      const canCancel =
        requested &&
        ((await can('transferencia.cancelar', h.origin_branch_id)) ||
          (await can('transferencia.cancelar', h.destination_branch_id)));
      const canResolve =
        h.status === 'PARTIALLY_RECEIVED' &&
        anyPending &&
        (await can('transferencia.resolver', h.destination_branch_id));
      result.push({
        id: h.id,
        number: h.number,
        status: h.status,
        originBranchId: h.origin_branch_id,
        originBranchName: h.origin_name,
        destinationBranchId: h.destination_branch_id,
        destinationBranchName: h.destination_name,
        note: h.note,
        requestedAt: new Date(h.requested_at).toISOString(),
        requestedByName: h.requested_by,
        sentAt: h.sent_at ? new Date(h.sent_at).toISOString() : null,
        sentByName: h.sent_by,
        receivedAt: h.received_at ? new Date(h.received_at).toISOString() : null,
        receivedByName: h.received_by,
        cancelledAt: h.cancelled_at ? new Date(h.cancelled_at).toISOString() : null,
        cancelledByName: h.cancelled_by,
        cancelReason: h.cancel_reason,
        hasPendingDifference: anyPending,
        can: {
          send: !!canSend,
          receive: !!canReceive,
          cancel: !!canCancel,
          resolve: canResolve,
          replenish: canResolve && (await can('transferencia.resolver', h.origin_branch_id)),
          writeOff: canResolve && (await can('stock.ajustar', h.destination_branch_id)),
        },
        totalCost: total === null ? null : formatDecimal(total, 2),
        items,
      });
    }
    return result;
  }
}

/** Producto de dos decimales exactos como texto (cantidad entera × costo de 6 decimales). */
function multiply(quantity: string, cost: string): string {
  const [whole = '0', frac = ''] = cost.split('.');
  const scale = 10n ** BigInt(frac.length);
  const cents = BigInt(whole) * scale + BigInt(frac || '0');
  const product = BigInt(quantity.split('.')[0]!) * cents;
  const digits = product.toString().padStart(frac.length + 1, '0');
  const cut = digits.length - frac.length;
  return frac.length === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
}
