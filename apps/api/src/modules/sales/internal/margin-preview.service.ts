import { Inject, Injectable } from '@nestjs/common';
import { type Database, marginPolicy } from '@sisrep/db';
import { money, type MoneyValue, toMoneyText } from '@sisrep/shared';
import { and, eq, or } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { lineMargin, priceForMargin, resolveMinMargin } from './domain/margin.js';
import { toHttpError } from './http.js';
import type { MarginLevel, MarginPolicy, TaxRates } from './domain/types.js';
import { DEFAULT_SALE_SETTINGS, taxesAt } from './postgres/postgres-ports.js';

export interface MarginPreviewInput {
  organizationId: string;
  price: string;
  unitCost: string;
  categoryId: string | null;
  /** Producto ya existente (su margen propio cuenta); null en un alta. */
  productId: string | null;
  /** Margen propio que se está escribiendo en el formulario; gana sobre el guardado. */
  draftMinMargin: string | null;
}

export interface MarginPreview {
  /** Fracción del precio, 4 decimales: '0.2000' = 20 %. */
  margin: string;
  /** Mínimo que aplica y de qué nivel sale; null si no hay ningún mínimo configurado. */
  minMargin: string | null;
  level: MarginLevel | null;
  belowMinimum: boolean;
  taxes: { iva: string; it: string };
}

export interface PriceQuoteInput {
  organizationId: string;
  unitCost: string;
  categoryId: string | null;
  /** Margen propio escrito en el alta; null si no tiene. */
  draftMinMargin: string | null;
  /** Uno de los dos: el precio escrito, o el margen objetivo del que sale el precio. */
  price?: string | undefined;
  targetMargin?: string | undefined;
}

export interface PriceQuote extends MarginPreview {
  /** Precio con 4 decimales: el escrito, o el que sale del margen objetivo. */
  price: string;
}

const DRAFT = 'draft';

/**
 * Vista previa del margen al fijar un precio (alta en un paso). Usa la misma fórmula y la misma
 * precedencia que la venta (domain/margin.ts): el frontend no recalcula nada (CLAUDE.md §3).
 */
@Injectable()
export class MarginPreviewService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async preview(input: MarginPreviewInput): Promise<MarginPreview> {
    const { taxes, policies, productRef } = await this.context(input);
    return this.judge(money(input.price), money(input.unitCost), taxes, policies, {
      id: productRef,
      categoryId: input.categoryId,
    });
  }

  /**
   * Precio y margen del alta guiada: con margen objetivo, el precio sale de priceForMargin (la
   * fórmula de la venta despejada); con precio, el margen sale de lineMargin. En los dos casos el
   * margen que se devuelve es el de lineMargin sobre el precio final, el mismo que verá la venta.
   */
  async quote(input: PriceQuoteInput): Promise<PriceQuote> {
    const { taxes, policies, productRef } = await this.context({ ...input, productId: null });
    const cost = money(input.unitCost);
    try {
      const price =
        input.targetMargin !== undefined
          ? priceForMargin({ cost, margin: money(input.targetMargin), taxes })
          : money(input.price ?? '0');
      const judged = this.judge(price, cost, taxes, policies, {
        id: productRef,
        categoryId: input.categoryId,
      });
      return { price: toMoneyText(price), ...judged };
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private async context(input: {
    organizationId: string;
    categoryId: string | null;
    productId: string | null;
    draftMinMargin: string | null;
  }): Promise<{ taxes: TaxRates; policies: MarginPolicy[]; productRef: string }> {
    // Como la venta: sin vigencias en tax_rule, las tasas de D-04 (DEFAULT_SALE_SETTINGS).
    const taxes =
      (await taxesAt(this.db, input.organizationId, new Date())) ?? DEFAULT_SALE_SETTINGS.taxes;
    const rows = await this.db
      .select()
      .from(marginPolicy)
      .where(
        and(
          eq(marginPolicy.organizationId, input.organizationId),
          or(
            eq(marginPolicy.level, 'GLOBAL'),
            input.categoryId ? eq(marginPolicy.categoryId, input.categoryId) : undefined,
            input.productId ? eq(marginPolicy.productId, input.productId) : undefined,
          ),
        ),
      );
    const productRef = input.productId ?? DRAFT;
    const policies: MarginPolicy[] = rows
      .filter((row) => !(input.draftMinMargin !== null && row.level === 'PRODUCT'))
      .map((row) => ({
        level: row.level,
        refId: row.productId ?? row.categoryId ?? null,
        minMargin: row.minMargin,
      }));
    if (input.draftMinMargin !== null) {
      policies.push({ level: 'PRODUCT', refId: productRef, minMargin: input.draftMinMargin });
    }
    return { taxes, policies, productRef };
  }

  private judge(
    price: MoneyValue,
    cost: MoneyValue,
    taxes: TaxRates,
    policies: readonly MarginPolicy[],
    product: { id: string; categoryId: string | null },
  ): MarginPreview {
    const margin = lineMargin({ net: price, cost, taxes });
    let applied: { level: MarginLevel; minMargin: string } | null;
    try {
      applied = resolveMinMargin(product, policies);
    } catch {
      // Sin margen global configurado no hay mínimo: la vista previa lo dice en lugar de fallar.
      applied = null;
    }
    return {
      margin: toMoneyText(margin),
      minMargin: applied?.minMargin ?? null,
      level: applied?.level ?? null,
      belowMinimum: applied ? margin.lt(money(applied.minMargin)) : false,
      taxes,
    };
  }
}
