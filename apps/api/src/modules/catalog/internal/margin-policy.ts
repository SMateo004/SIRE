import { HttpStatus } from '@nestjs/common';
import { marginPolicy, type Transaction } from '@sisrep/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AuditService } from '../../../infra/audit/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { sameRate } from './rates.js';

// Margen mínimo por producto, categoría y global (ADR-017, D-05): una fila de margin_policy por
// destino, la misma que lee ventas con la precedencia producto > categoría > global. Cambiarlo pide
// precio.editar (CLAUDE.md §4) y deja margin_policy.changed.
//
// [SUPUESTO P-4] El catálogo escribe margin_policy (tabla de ventas), el ajuste del interruptor
// (configuración) y location/product_branch (inventario) directamente, sin pasar por un servicio de
// esos módulos como pide CLAUDE.md §5: ninguno lo expone todavía y esos archivos son de otras
// sesiones. Queda anotado para moverlo cuando existan.

export type PolicyTarget =
  | { level: 'PRODUCT'; productId: string }
  | { level: 'CATEGORY'; categoryId: string }
  | { level: 'GLOBAL' };

export const marginPermissionRequired = () =>
  new PublicHttpError(
    HttpStatus.FORBIDDEN,
    'MARGIN_PERMISSION_REQUIRED',
    'Cambiar el margen mínimo requiere el permiso precio.editar.',
  );

/** Fija (o quita con null) el margen mínimo del destino. Sin cambio real, no escribe ni audita. */
export async function setMarginPolicy(
  tx: Transaction,
  audit: AuditService,
  organizationId: string,
  target: PolicyTarget,
  minMargin: string | null,
): Promise<void> {
  const productId = target.level === 'PRODUCT' ? target.productId : null;
  const categoryId = target.level === 'CATEGORY' ? target.categoryId : null;
  const [current] = await tx
    .select({ id: marginPolicy.id, minMargin: marginPolicy.minMargin })
    .from(marginPolicy)
    .where(
      and(
        eq(marginPolicy.organizationId, organizationId),
        eq(marginPolicy.level, target.level),
        productId ? eq(marginPolicy.productId, productId) : isNull(marginPolicy.productId),
        categoryId ? eq(marginPolicy.categoryId, categoryId) : isNull(marginPolicy.categoryId),
      ),
    )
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
  await audit.record(tx, {
    action: 'margin_policy.changed',
    entityType: 'margin_policy',
    entityId,
    before: snapshot(previous),
    after: snapshot(minMargin),
  });
}

/** Margen mínimo propio del producto (no el que resulta de la precedencia). */
export async function productMinMargin(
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
