import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Database, Transaction } from '@sisrep/db';
import { DEFAULT_TIME_ZONE, money, MoneyDecimal, type MoneyValue } from '@sisrep/shared';
import { sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { PAYMENT_METHODS, type PaymentMethod } from './domain/index.js';

// Reporte de ventas del día y caja de una sucursal. El reporte solo lee; el cierre se registra aparte
// (POST /caja/cierres, CashCloseService) y el reporte muestra el vigente.
// - El día es el de Bolivia (America/La_Paz), por la fecha de la venta.
// - Una venta anulada se lista, pero no suma a la caja ni al total.
// - Las devoluciones del día en la sucursal se cuentan por su forma de reintegro (migración 0020):
//   solo las de efectivo se restan del efectivo esperado.
// - El costo es el costo congelado de las unidades netas (vendidas menos devueltas, línea por línea)
//   de las ventas completadas del día, y viaja solo con producto.ver_costo. Cuenta todas las
//   devoluciones de esas ventas, también las de días posteriores ([SUPUESTO], PLAN.md §1).

const two = (value: MoneyValue) => value.toDecimalPlaces(2).toFixed(2);
const sum = (values: readonly string[]) =>
  values.reduce((acc, v) => acc.plus(money(v)), new MoneyDecimal(0));

/** Hoy en Bolivia, como AAAA-MM-DD (en-CA da ese formato). */
export function todayInBolivia(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(now);
}

type SaleRow = {
  id: string;
  number: string;
  status: 'COMPLETED' | 'VOIDED';
  created_at: string;
  seller: string;
  total: string;
  discount: string;
  iva: string;
  it: string;
  below_minimum: boolean;
  physical_invoice_number: string | null;
  payments: { method: PaymentMethod; amount: string; change: string }[] | null;
  cost: string | null;
};

export interface CashCloseRecord {
  id: string;
  branchId: string;
  businessDate: string;
  expectedCash: string;
  countedCash: string;
  difference: string;
  reason: string | null;
  closedBy: string;
  closedAt: string;
  supersedesId: string | null;
}

type CloseRow = {
  id: string;
  branch_id: string;
  business_date: string;
  expected_cash: string;
  counted_cash: string;
  difference: string;
  reason: string | null;
  closed_by: string;
  created_at: string | Date;
  supersedes_id: string | null;
};

export const closeView = (row: CloseRow): CashCloseRecord => ({
  id: row.id,
  branchId: row.branch_id,
  businessDate: row.business_date,
  expectedCash: two(money(row.expected_cash)),
  countedCash: two(money(row.counted_cash)),
  // Puede ser negativa (faltante): money() solo acepta importes no negativos.
  difference: two(new MoneyDecimal(row.difference)),
  reason: row.reason,
  closedBy: row.closed_by,
  closedAt: new Date(row.created_at).toISOString(),
  supersedesId: row.supersedes_id,
});

/** El cierre vigente de una sucursal y un día: el que ningún otro reemplazó. */
export async function effectiveClose(
  db: Database | Transaction,
  organizationId: string,
  branchId: string,
  date: string,
): Promise<CashCloseRecord | null> {
  const rows = await db.execute<CloseRow>(sql`
    select c.id, c.branch_id, c.business_date::text as business_date,
           c.expected_cash::text as expected_cash, c.counted_cash::text as counted_cash,
           c.difference::text as difference, c.reason, u.username as closed_by, c.created_at,
           c.supersedes_id
    from cash_close c join app_user u on u.id = c.closed_by_user_id
    where c.organization_id = ${organizationId} and c.branch_id = ${branchId}
      and c.business_date = ${date}::date
      and not exists (select 1 from cash_close n where n.supersedes_id = c.id)
    order by c.created_at desc
    limit 1`);
  const row = rows.rows[0];
  return row ? closeView(row) : null;
}

@Injectable()
export class DailyReportService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async report(
    organizationId: string,
    branchId: string | null,
    date: string,
    db: Database | Transaction = this.db,
  ) {
    if (branchId === null) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ACTIVE_BRANCH_REQUIRED',
        'Elige la sucursal del reporte o una sucursal activa.',
      );
    }
    const branches = await db.execute<{ id: string; name: string }>(sql`
      select id, name from branch
      where organization_id = ${organizationId} and id = ${branchId} and active`);
    const branch = branches.rows[0];
    if (!branch) throw new NotFoundException();

    const from = sql`(${date}::date)::timestamp at time zone ${DEFAULT_TIME_ZONE}`;
    const to = sql`(${date}::date + 1)::timestamp at time zone ${DEFAULT_TIME_ZONE}`;
    const sales = await db.execute<SaleRow>(sql`
      select s.id, s.number::text as number, s.status, s.created_at, u.username as seller,
             s.total::text as total, s.discount::text as discount, s.iva::text as iva,
             s.it::text as it, s.below_minimum, s.physical_invoice_number,
             (select json_agg(json_build_object('method', p.method, 'amount', p.amount::text,
                                                'change', p.change::text) order by p.created_at)
              from sale_payment p where p.sale_id = s.id) as payments,
             -- Costo congelado de las unidades netas: cada línea, por lo que no se devolvió.
             -- Redondeado a 4 decimales: con costo promedio, 30,02 × 2/3 no es exacto.
             (select round(sum(i.cost * (i.quantity - coalesce(
                       (select sum(r.quantity) from sale_return_item r where r.sale_item_id = i.id),
                       0)) / i.quantity), 4)::text
              from sale_item i where i.sale_id = s.id) as cost
      from sale s join app_user u on u.id = s.seller_user_id
      where s.organization_id = ${organizationId} and s.branch_id = ${branchId}
        and s.created_at >= ${from} and s.created_at < ${to}
      order by s.number`);
    const returns = await db.execute<{ method: PaymentMethod; count: number; total: string }>(sql`
      select refund_method as method, count(*)::int as count, sum(refund_total)::text as total
      from sale_return
      where organization_id = ${organizationId} and branch_id = ${branchId}
        and created_at >= ${from} and created_at < ${to}
      group by refund_method`);
    const close = await effectiveClose(db, organizationId, branchId, date);

    const completed = sales.rows.filter((s) => s.status === 'COMPLETED');
    const voided = sales.rows.filter((s) => s.status === 'VOIDED');
    const refundsOf = (method: PaymentMethod) =>
      money(returns.rows.find((r) => r.method === method)?.total ?? '0');
    const byMethod = PAYMENT_METHODS.map((method) => {
      const paidWith = completed.filter((s) => (s.payments ?? []).some((p) => p.method === method));
      const mine = completed.flatMap((s) => (s.payments ?? []).filter((p) => p.method === method));
      const received = sum(mine.map((p) => p.amount));
      const change = sum(mine.map((p) => p.change));
      return {
        method,
        salesCount: paidWith.length,
        received: two(received),
        change: two(change),
        net: two(received.minus(change)),
        refunds: two(refundsOf(method)),
      };
    });
    const cashNet = money(byMethod.find((m) => m.method === 'CASH')!.net);
    const expectedCash = two(cashNet.minus(refundsOf('CASH')));

    return {
      date,
      branch: { id: branch.id, name: branch.name },
      sales: sales.rows.map((s) => ({
        id: s.id,
        number: Number(s.number),
        status: s.status,
        createdAt: new Date(s.created_at).toISOString(),
        seller: s.seller,
        total: two(money(s.total)),
        belowMinimum: s.below_minimum,
        physicalInvoiceNumber: s.physical_invoice_number,
        payments: (s.payments ?? []).map((p) => ({
          method: p.method,
          amount: two(money(p.amount)),
          change: two(money(p.change)),
        })),
      })),
      summary: {
        completedCount: completed.length,
        completedTotal: two(sum(completed.map((s) => s.total))),
        voidedCount: voided.length,
        voidedTotal: two(sum(voided.map((s) => s.total))),
        discount: two(sum(completed.map((s) => s.discount))),
        iva: two(sum(completed.map((s) => s.iva))),
        it: two(sum(completed.map((s) => s.it))),
        belowMinimumCount: completed.filter((s) => s.below_minimum).length,
        cost: two(sum(completed.map((s) => s.cost ?? '0'))),
      },
      cashClose: {
        byMethod,
        refunds: {
          count: returns.rows.reduce((acc, r) => acc + r.count, 0),
          total: two(sum(returns.rows.map((r) => r.total))),
        },
        expectedCash,
        // El cierre congela el esperado de su momento: si después hubo ventas o devoluciones, avisa.
        close: close ? { ...close, changedSinceClose: close.expectedCash !== expectedCash } : null,
      },
    };
  }
}
