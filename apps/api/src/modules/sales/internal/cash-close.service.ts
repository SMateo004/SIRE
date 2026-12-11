import { ForbiddenException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { cashClose, type Database } from '@sisrep/db';
import { money } from '@sisrep/shared';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { PermissionService, type PermissionSubject } from '../../access/index.js';
import {
  type CashCloseRecord,
  DailyReportService,
  effectiveClose,
  todayInBolivia,
} from './daily-report.service.js';

// Cierre de caja real [SUPUESTO MW-14]: el efectivo contado, la diferencia con el esperado y el motivo
// quedan en un cierre inmutable (cash_close, migración 0020). Pide caja.cerrar en la sucursal.
// - El esperado lo calcula la API al cerrar (el mismo del reporte del día); el cliente solo manda lo
//   contado.
// - Con diferencia, el motivo es obligatorio. Sin diferencia, es opcional.
// - Un día se cierra una vez por sucursal. Corregir es registrar otro cierre que reemplaza al vigente
//   (supersedesId), siempre con motivo. El reemplazado queda como estaba.
// - Cerrar no bloquea ventas: lo que pase después lo marca el reporte (changedSinceClose).

export interface CloseInput {
  branchId?: string | undefined;
  fecha?: string | undefined;
  countedCash: string;
  reason?: string | undefined;
  supersedesId?: string | undefined;
}

const two = (text: string) => money(text).toDecimalPlaces(2).toFixed(2);
/** Contado − esperado, a 2 decimales: la única cuenta de la diferencia (cierre y vista previa). */
export const cashDifference = (counted: string, expected: string) =>
  money(counted).minus(money(expected)).toFixed(2);

export interface CashDifferencePreview {
  expectedCash: string;
  countedCash: string;
  difference: string;
  reasonRequired: boolean;
}
const rule = (status: number, code: string, message: string) =>
  new PublicHttpError(status, code, message);

@Injectable()
export class CashCloseService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly reports: DailyReportService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Vista previa de la diferencia antes de cerrar: la misma cuenta del cierre, calculada solo aquí.
   * La pantalla no resta nada: muestra lo que responde este método. No escribe ni audita.
   */
  async preview(
    account: PermissionSubject,
    activeBranchId: string | null,
    input: Pick<CloseInput, 'branchId' | 'fecha' | 'countedCash'> & {
      correcting?: boolean | undefined;
    },
  ): Promise<CashDifferencePreview> {
    const branchId = input.branchId ?? activeBranchId;
    if (branchId === null) {
      throw rule(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ACTIVE_BRANCH_REQUIRED',
        'Elige la sucursal del cierre o una sucursal activa.',
      );
    }
    if (!(await this.permissions.has(account, 'caja.cerrar', branchId))) {
      throw new ForbiddenException();
    }
    const date = input.fecha ?? todayInBolivia();
    const report = await this.reports.report(account.organizationId, branchId, date);
    const expected = report.cashClose.expectedCash;
    const counted = two(input.countedCash);
    const difference = cashDifference(counted, expected);
    return {
      expectedCash: expected,
      countedCash: counted,
      difference,
      reasonRequired: difference !== '0.00' || input.correcting === true,
    };
  }

  async close(
    account: PermissionSubject,
    activeBranchId: string | null,
    input: CloseInput,
  ): Promise<CashCloseRecord> {
    const org = account.organizationId;
    const branchId = input.branchId ?? activeBranchId;
    if (branchId === null) {
      throw rule(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ACTIVE_BRANCH_REQUIRED',
        'Elige la sucursal del cierre o una sucursal activa.',
      );
    }
    if (!(await this.permissions.has(account, 'caja.cerrar', branchId))) {
      throw new ForbiddenException();
    }
    const date = input.fecha ?? todayInBolivia();
    if (date > todayInBolivia()) {
      throw rule(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CASH_CLOSE_FUTURE_DATE',
        'No se puede cerrar la caja de un día que todavía no llegó.',
      );
    }
    const reason = input.reason?.trim() || null;

    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('cash_close:' || ${branchId} || ':' || ${date}))`,
      );
      const report = await this.reports.report(org, branchId, date, tx);
      const expected = report.cashClose.expectedCash;
      const counted = two(input.countedCash);
      const difference = cashDifference(counted, expected);
      if (reason === null && (difference !== '0.00' || input.supersedesId)) {
        throw rule(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CASH_CLOSE_REASON_REQUIRED',
          input.supersedesId
            ? 'Escribe por qué se corrige el cierre.'
            : 'Hay diferencia entre lo contado y lo esperado: escribe el motivo.',
        );
      }
      const current = await effectiveClose(tx, org, branchId, date);
      if (!input.supersedesId && current) {
        throw rule(
          HttpStatus.CONFLICT,
          'CASH_ALREADY_CLOSED',
          'La caja de ese día ya está cerrada: para corregirla, registra un cierre que la reemplace.',
        );
      }
      if (input.supersedesId && current?.id !== input.supersedesId) {
        throw rule(
          HttpStatus.CONFLICT,
          'CASH_CLOSE_SUPERSEDED',
          'Solo se corrige el cierre vigente de esa sucursal y ese día.',
        );
      }
      const [row] = await tx
        .insert(cashClose)
        .values({
          organizationId: org,
          branchId,
          businessDate: date,
          expectedCash: expected,
          countedCash: counted,
          difference,
          reason,
          summary: report.cashClose,
          closedByUserId: account.id,
          supersedesId: input.supersedesId ?? null,
        })
        .returning({ id: cashClose.id });
      await this.audit.record(tx, {
        action: 'cash.closed',
        entityType: 'cash_close',
        entityId: row!.id,
        branchId,
        after: {
          branchId,
          businessDate: date,
          expectedCash: expected,
          countedCash: counted,
          difference,
          supersedesId: input.supersedesId ?? null,
        },
        reason,
      });
      return (await effectiveClose(tx, org, branchId, date))!;
    });
  }
}
