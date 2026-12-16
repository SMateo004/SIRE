import {
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { location, purchase, purchaseExtraCost, purchaseItem, type Database } from '@sisrep/db';
import {
  allocateExtraCosts,
  AMOUNT_DECIMALS,
  formatDecimal,
  realUnitCosts,
  UNIT_COST_DECIMALS,
} from '@sisrep/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { PermissionService, type PermissionSubject } from '../../access/index.js';
import { type CostMarginWarning, PriceChangeService } from '../../catalog/index.js';
import { StockService } from '../../inventory/index.js';
import type { purchaseBody, purchaseResponse } from './schemas.js';

type PurchaseBody = z.infer<typeof purchaseBody>;
type PurchaseResponse = z.infer<typeof purchaseResponse>;

interface Actor {
  readonly account: PermissionSubject & { id: string; organizationId: string };
}

const decimalText = (value: string): string =>
  value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

// Compra = ingreso de mercadería confirmado en una transacción (sin borrador en el piloto
// [SUPUESTO]): calcula el prorrateo y el costo real de cada ítem, da entrada en el kardex con ese
// costo real (que actualiza el promedio ponderado) y deja la auditoría. Si algo falla, nada queda.
@Injectable()
export class PurchaseService {
  private readonly logger = new Logger(PurchaseService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly stock: StockService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
    private readonly prices: PriceChangeService,
  ) {}

  async create(actor: Actor, body: PurchaseBody): Promise<PurchaseResponse> {
    await this.requireToRegister(actor, body.branchId);
    const { allocated, realCosts } = this.costs(body);
    const organizationId = actor.account.organizationId;
    // Promedio que va dejando cada entrada: con el último de cada repuesto se juzga el precio.
    const averages = new Map<string, string>();

    const purchaseId = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(purchase)
        .values({
          organizationId,
          branchId: body.branchId,
          status: 'CONFIRMED',
          supplierName: body.supplierName ?? null,
          supplierDocument: body.supplierDocument ?? null,
          notes: body.notes ?? null,
          createdBy: actor.account.id,
        })
        .returning({ id: purchase.id });
      const id = created!.id;

      // Todos los cerrojos de costo antes del primer movimiento y en orden de producto, como la venta:
      // dos compras con los mismos productos en otro orden se esperan, no se bloquean en cruz (H1).
      await this.stock.lockProducts(
        tx,
        organizationId,
        body.branchId,
        body.items.map((item) => item.productId),
      );

      for (const [index, item] of body.items.entries()) {
        const moved = await this.stock.recordMovement(tx, {
          organizationId,
          branchId: body.branchId,
          productId: item.productId,
          type: 'PURCHASE_ENTRY',
          quantity: item.quantity,
          unitCost: realCosts[index]!,
          location: item.location ?? null,
          reason: `Compra ${id}`,
          referenceType: 'purchase',
          referenceId: id,
          userId: actor.account.id,
        });
        if (moved.averageCost !== null) averages.set(item.productId, moved.averageCost);
        await tx.insert(purchaseItem).values({
          organizationId,
          purchaseId: id,
          lineNumber: index + 1,
          productId: item.productId,
          branchId: body.branchId,
          locationId: moved.locationId,
          quantity: item.quantity,
          unitCost: item.unitCost,
          allocatedExtra: allocated[index]!,
          realUnitCost: realCosts[index]!,
          movementId: moved.movementId,
        });
      }
      if (body.extraCosts.length > 0) {
        await tx.insert(purchaseExtraCost).values(
          body.extraCosts.map((e) => ({
            organizationId,
            purchaseId: id,
            kind: e.kind,
            description: e.description ?? null,
            amount: e.amount,
            allocation: e.allocation,
          })),
        );
      }
      await this.audit.record(tx, {
        action: 'purchase.created',
        entityType: 'purchase',
        entityId: id,
        after: {
          branchId: body.branchId,
          status: 'CONFIRMED',
          itemCount: body.items.length,
          extraCostCount: body.extraCosts.length,
          supplierName: body.supplierName ?? null,
          supplierDocument: body.supplierDocument ?? null,
        },
        branchId: body.branchId,
      });
      return id;
    });
    const registered = await this.get(actor, purchaseId);
    if (!(await this.permissions.has(actor.account, 'margen.ver'))) return registered;
    // La compra ya está confirmada: si el aviso falla, no se puede devolver un error (parecería que
    // no se registró). Sin el campo, la pantalla dice que no se pudo revisar.
    try {
      const marginWarnings = await this.prices.costWarnings(
        organizationId,
        body.branchId,
        averages,
      );
      return { ...registered, marginWarnings };
    } catch (error) {
      this.logger.error({ err: error }, 'No se pudo revisar el margen tras la compra');
      return registered;
    }
  }

  /** El mismo aviso antes de confirmar, con el promedio proyectado. No escribe nada. */
  async previewMargins(
    actor: Actor,
    body: PurchaseBody,
  ): Promise<{ marginWarnings: CostMarginWarning[] }> {
    await this.requireToRegister(actor, body.branchId);
    // Sin margen.ver, probar costos y mirar los avisos revelaría el margen.
    if (!(await this.permissions.has(actor.account, 'margen.ver'))) throw new ForbiddenException();
    const { realCosts } = this.costs(body);
    const organizationId = actor.account.organizationId;
    const averages = await this.stock.projectAverages(
      organizationId,
      body.branchId,
      body.items.map((item, index) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitCost: realCosts[index]!,
      })),
    );
    return {
      marginWarnings: await this.prices.costWarnings(organizationId, body.branchId, averages),
    };
  }

  // La ruta exige compra.crear. Cargar costos exige compra.registrar_costo; la compra nace
  // confirmada, así que también compra.confirmar; y dar entrada en la sucursal, compra.recepcionar
  // allí (CLAUDE.md §4) [SUPUESTO: los cuatro en una sola operación, sin borrador].
  private async requireToRegister(actor: Actor, branchId: string): Promise<void> {
    for (const key of ['compra.registrar_costo', 'compra.confirmar'] as const) {
      if (!(await this.permissions.has(actor.account, key))) throw new ForbiddenException();
    }
    await this.permissions.requireInBranch(actor, 'compra.recepcionar', branchId);
  }

  /** Prorrateo y costo real por línea. */
  private costs(body: PurchaseBody): { allocated: string[]; realCosts: string[] } {
    let allocated: string[];
    try {
      allocated = allocateExtraCosts(
        body.items,
        body.extraCosts.map((e) => ({ amount: e.amount, method: e.allocation })),
      );
    } catch (error) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ALLOCATION_IMPOSSIBLE',
        error instanceof Error ? error.message : 'No se pueden repartir los costos adicionales.',
      );
    }
    return { allocated, realCosts: realUnitCosts(body.items, allocated) };
  }

  async get(actor: Actor, id: string): Promise<PurchaseResponse> {
    const organizationId = actor.account.organizationId;
    const [found] = await this.db
      .select()
      .from(purchase)
      .where(and(eq(purchase.id, id), eq(purchase.organizationId, organizationId)));
    if (!found) throw new NotFoundException();
    // Una compra es de una sucursal: verla exige el permiso de recepción allí o el de organización.
    if (!(await this.permissions.has(actor.account, 'compra.registrar_costo'))) {
      await this.permissions.requireInBranch(actor, 'compra.recepcionar', found.branchId);
    }
    const items = await this.db
      .select({
        lineNumber: purchaseItem.lineNumber,
        productId: purchaseItem.productId,
        quantity: purchaseItem.quantity,
        location: location.code,
        movementId: purchaseItem.movementId,
        unitCost: purchaseItem.unitCost,
        allocatedExtra: purchaseItem.allocatedExtra,
        realUnitCost: purchaseItem.realUnitCost,
      })
      .from(purchaseItem)
      .innerJoin(location, eq(location.id, purchaseItem.locationId))
      .where(eq(purchaseItem.purchaseId, id))
      .orderBy(asc(purchaseItem.lineNumber));
    const extras = await this.db
      .select({
        kind: purchaseExtraCost.kind,
        description: purchaseExtraCost.description,
        amount: purchaseExtraCost.amount,
        allocation: purchaseExtraCost.allocation,
      })
      .from(purchaseExtraCost)
      .where(eq(purchaseExtraCost.purchaseId, id))
      .orderBy(asc(purchaseExtraCost.id));
    return {
      id: found.id,
      branchId: found.branchId,
      status: found.status,
      supplierName: found.supplierName,
      supplierDocument: found.supplierDocument,
      notes: found.notes,
      createdBy: found.createdBy,
      createdAt: found.createdAt.toISOString(),
      items: items.map((i) => ({
        ...i,
        quantity: decimalText(i.quantity),
        unitCost: formatDecimal(i.unitCost, UNIT_COST_DECIMALS),
        allocatedExtra: formatDecimal(i.allocatedExtra, AMOUNT_DECIMALS),
        realUnitCost: formatDecimal(i.realUnitCost, UNIT_COST_DECIMALS),
      })),
      extraCosts: extras.map((e) => ({ ...e, amount: formatDecimal(e.amount, AMOUNT_DECIMALS) })),
    };
  }
}
