import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Database } from '@sisrep/db';
import { DEFAULT_TIME_ZONE, money, MoneyDecimal, type MoneyValue } from '@sisrep/shared';
import { sql } from 'drizzle-orm';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { PAYMENT_METHODS, type PaymentMethod } from './domain/index.js';

// Reporte de ventas del día y cierre de caja: solo lectura, sin registro del cierre [SUPUESTO MW-13].
// - El día es el de Bolivia (America/La_Paz), por la fecha de la venta.
// - Una venta anulada se lista, pero no suma a la caja ni al total.
// - Las devoluciones del día en la sucursal se restan del efectivo esperado: se reintegran en
//   efectivo, porque la devolución no registra la forma de pago.
// - El costo (suma del costo congelado en las líneas) viaja solo con producto.ver_costo.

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

@Injectable()
export class DailyReportService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async report(organizationId: string, branchId: string | null, date: string) {
    if (branchId === null) {
      throw new PublicHttpError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ACTIVE_BRANCH_REQUIRED',
        'Elige la sucursal del reporte o una sucursal activa.',
      );
    }
    const branches = await this.db.execute<{ id: string; name: string }>(sql`
      select id, name from branch
      where organization_id = ${organizationId} and id = ${branchId} and active`);
    const branch = branches.rows[0];
    if (!branch) throw new NotFoundException();

    const from = sql`(${date}::date)::timestamp at time zone ${DEFAULT_TIME_ZONE}`;
    const to = sql`(${date}::date + 1)::timestamp at time zone ${DEFAULT_TIME_ZONE}`;
    const sales = await this.db.execute<SaleRow>(sql`
      select s.id, s.number::text as number, s.status, s.created_at, u.username as seller,
             s.total::text as total, s.discount::text as discount, s.iva::text as iva,
             s.it::text as it, s.below_minimum, s.physical_invoice_number,
             (select json_agg(json_build_object('method', p.method, 'amount', p.amount::text,
                                                'change', p.change::text) order by p.created_at)
              from sale_payment p where p.sale_id = s.id) as payments,
             (select sum(i.cost)::text from sale_item i where i.sale_id = s.id) as cost
      from sale s join app_user u on u.id = s.seller_user_id
      where s.organization_id = ${organizationId} and s.branch_id = ${branchId}
        and s.created_at >= ${from} and s.created_at < ${to}
      order by s.number`);
    const returns = await this.db.execute<{ count: number; total: string }>(sql`
      select count(*)::int as count, coalesce(sum(refund_total), 0)::text as total
      from sale_return
      where organization_id = ${organizationId} and branch_id = ${branchId}
        and created_at >= ${from} and created_at < ${to}`);

    const completed = sales.rows.filter((s) => s.status === 'COMPLETED');
    const voided = sales.rows.filter((s) => s.status === 'VOIDED');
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
      };
    });
    const refunds = returns.rows[0] ?? { count: 0, total: '0' };
    const cashNet = money(byMethod.find((m) => m.method === 'CASH')!.net);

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
        refunds: { count: refunds.count, total: two(money(refunds.total)) },
        expectedCash: two(cashNet.minus(money(refunds.total))),
      },
    };
  }
}
