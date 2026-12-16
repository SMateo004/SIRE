import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@sisrep/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type CashCloseRecord,
  type CashPreview,
  closeCash,
  type DailyReport,
  fetchDailyReport,
  previewCashDifference,
} from '../../api/admin';
import type { Me, PaymentMethod } from '../../api/counter';
import { formatBs } from '../../counter/format';
import { canCloseCash, canSeeCost, cashAmount } from '../../counter/rules';
import { CASH } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { EmptyState } from '../../design/EmptyState';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { PAYMENT_LABELS } from '../counter/Charge';
import { CounterLayout } from '../counter/CounterLayout';
import { describeError } from '../product/describe-error';
import styles from './CashScreen.module.css';

export function CashScreen() {
  return <CounterLayout path="/caja">{(me) => <Cash me={me} />}</CounterLayout>;
}

/** Hoy en Bolivia, como AAAA-MM-DD (en-CA da ese formato). */
export function todayInBolivia(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(now);
}

const time = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: DEFAULT_TIME_ZONE,
});

const methodLabel = (method: string) => PAYMENT_LABELS[method as PaymentMethod] ?? method;

/**
 * Ventas del día y caja de una sucursal (GET /reportes/ventas-del-dia). Con caja.cerrar se registra
 * el cierre: lo contado, la diferencia con el esperado y el motivo (POST /caja/cierres, MW-14). El
 * cierre no se edita: corregirlo es otro cierre. El costo se muestra solo con producto.ver_costo.
 */
function Cash({ me }: { me: Me }) {
  const [date, setDate] = useState(todayInBolivia);
  const [branchId, setBranchId] = useState(me.activeBranchId ?? me.branches[0]?.id ?? '');
  const [report, setReport] = useState<DailyReport | null>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState<{ date: string; branchId: string } | null>(null);
  const showCost = canSeeCost(me.permissions);
  const mayClose = canCloseCash(me.permissions);

  const load = useCallback(async (day: string, branch: string) => {
    setLoading(true);
    setNotice('');
    try {
      setReport(await fetchDailyReport(day, branch || null));
      setShown({ date: day, branchId: branch });
    } catch (cause) {
      setReport(null);
      setNotice(describeError(cause, CASH.loadFailed));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(todayInBolivia(), me.activeBranchId ?? me.branches[0]?.id ?? '');
  }, [load, me]);

  return (
    <div className={styles.screen}>
      <Form
        aria-label="Elegir día y sucursal"
        className={styles.filters}
        submitLabel={CASH.show}
        submitting={loading}
        onSubmit={() => void load(date, branchId)}
      >
        <Field
          label="Fecha"
          type="date"
          value={date}
          max={todayInBolivia()}
          onChange={(event) => setDate(event.target.value)}
        />
        {me.branches.length > 0 && (
          <Select
            label="Sucursal del reporte"
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
          >
            {me.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </Form>
      <Notice tone="danger">{notice}</Notice>
      {report && (
        <article className={styles.report} aria-label={`Reporte de ${report.branch.name}`}>
          <h2 className={styles.subtitle}>
            {report.branch.name}, {report.date.split('-').reverse().join('/')}
          </h2>
          <p className={styles.help}>{CASH.readOnly}</p>
          <section aria-labelledby="resumen" className={styles.block}>
            <h3 id="resumen" className={styles.blockTitle}>
              Resumen
            </h3>
            <ul className={styles.facts}>
              <li>
                Completadas: {report.summary.completedCount}, por{' '}
                {formatBs(report.summary.completedTotal)}.
              </li>
              <li>
                Anuladas: {report.summary.voidedCount}, por {formatBs(report.summary.voidedTotal)}.
              </li>
              <li>Descuentos: {formatBs(report.summary.discount)}.</li>
              <li>
                IVA: {formatBs(report.summary.iva)} · IT: {formatBs(report.summary.it)}.
              </li>
              <li>Ventas bajo el margen mínimo: {report.summary.belowMinimumCount}.</li>
              {showCost && report.summary.cost !== undefined && (
                <li>Costo de lo vendido: {formatBs(report.summary.cost)}.</li>
              )}
            </ul>
          </section>
          <section aria-labelledby="caja" className={styles.block}>
            <h3 id="caja" className={styles.blockTitle}>
              Cierre de caja
            </h3>
            <table className={styles.table}>
              <caption>Caja por forma de pago</caption>
              <thead>
                <tr>
                  <th scope="col">Forma de pago</th>
                  <th scope="col">Ventas</th>
                  <th scope="col">Recibido</th>
                  <th scope="col">Cambio</th>
                  <th scope="col">Neto</th>
                  <th scope="col">Devuelto</th>
                </tr>
              </thead>
              <tbody>
                {report.cashClose.byMethod.map((m) => (
                  <tr key={m.method}>
                    <td>{methodLabel(m.method)}</td>
                    <td>{m.salesCount}</td>
                    <td>{formatBs(m.received)}</td>
                    <td>{formatBs(m.change)}</td>
                    <td>{formatBs(m.net)}</td>
                    <td>{formatBs(m.refunds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Devoluciones del día: {report.cashClose.refunds.count}, por{' '}
              {formatBs(report.cashClose.refunds.total)}.
            </p>
            <p className={styles.expected}>
              {CASH.expected(formatBs(report.cashClose.expectedCash))}
            </p>
            <p className={styles.help}>{CASH.refundsHelp}</p>
            {report.cashClose.close && <CloseSummary close={report.cashClose.close} />}
            {mayClose && shown && (
              <CloseForm
                key={`${shown.branchId}:${shown.date}:${report.cashClose.close?.id ?? ''}`}
                date={shown.date}
                branchId={shown.branchId}
                expectedCash={report.cashClose.expectedCash}
                current={report.cashClose.close}
                onClosed={() => void load(shown.date, shown.branchId)}
              />
            )}
          </section>
          <section aria-labelledby="ventas" className={styles.block}>
            <h3 id="ventas" className={styles.blockTitle}>
              Ventas
            </h3>
            {report.sales.length === 0 ? (
              <EmptyState title={CASH.noSales.title} hint={CASH.noSales.hint} />
            ) : (
              <table className={styles.table}>
                <caption>Ventas del día</caption>
                <thead>
                  <tr>
                    <th scope="col">N.º</th>
                    <th scope="col">Hora</th>
                    <th scope="col">Vendedor</th>
                    <th scope="col">Pago</th>
                    <th scope="col">Factura</th>
                    <th scope="col">Total</th>
                    <th scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {report.sales.map((s) => (
                    <tr key={s.id} data-status={s.status}>
                      <td>{s.number}</td>
                      <td>{time.format(new Date(s.createdAt))}</td>
                      <td>{s.seller}</td>
                      <td>
                        {s.payments
                          .map((p) => `${methodLabel(p.method)} · ${formatBs(p.amount)}`)
                          .join(', ')}
                      </td>
                      <td>{s.physicalInvoiceNumber ?? '—'}</td>
                      <td>{formatBs(s.total)}</td>
                      <td>{s.status === 'COMPLETED' ? 'Completada' : 'Anulada'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <div className={styles.actions}>
            <Button variant="secondary" onClick={() => window.print()}>
              Imprimir
            </Button>
          </div>
        </article>
      )}
    </div>
  );
}

function CloseSummary({ close }: { close: CashCloseRecord & { changedSinceClose: boolean } }) {
  return (
    <div className={styles.closed} aria-label="Cierre registrado" role="group">
      <p>
        {`Caja cerrada por ${close.closedBy} a las ${time.format(new Date(close.closedAt))}: contado ${formatBs(close.countedCash)}, esperado ${formatBs(close.expectedCash)}, diferencia ${formatBs(close.difference)}.`}
      </p>
      {close.reason && <p>{`Motivo: ${close.reason}`}</p>}
      {close.supersedesId && <p className={styles.help}>Este cierre corrige uno anterior.</p>}
      {close.changedSinceClose && (
        <Notice tone="warning">
          Después del cierre hubo ventas o devoluciones: el efectivo esperado de hoy ya no es el del
          cierre.
        </Notice>
      )}
    </div>
  );
}

function CloseForm({
  date,
  branchId,
  expectedCash,
  current,
  onClosed,
}: {
  date: string;
  branchId: string;
  expectedCash: string;
  current: CashCloseRecord | null;
  onClosed: () => void;
}) {
  const [open, setOpen] = useState(current === null);
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ counted?: string; reason?: string }>({});
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  const amount = cashAmount(counted);
  const correcting = current !== null;
  // La diferencia la calcula la API (POST /caja/diferencia), la misma cuenta del cierre: la web no
  // resta nada. `preview` es la respuesta para lo que está escrito ahora.
  const [preview, setPreview] = useState<{ counted: string; data: CashPreview } | null>(null);
  useEffect(() => {
    if (amount === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      previewCashDifference({ branchId, fecha: date, countedCash: amount, correcting })
        .then((data) => {
          if (!cancelled) setPreview({ counted: amount, data });
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [amount, branchId, date, correcting]);
  const shown = amount !== null && preview?.counted === amount ? preview.data : null;
  const difference = shown?.difference ?? null;

  if (!open) {
    return (
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Corregir cierre
        </Button>
      </div>
    );
  }

  async function ask() {
    setNotice('');
    if (amount === null) {
      setErrors({ counted: CASH.missingCounted });
      return;
    }
    // Se pregunta a la API en este momento: no se decide con una vista previa que pudo quedar vieja.
    let fresh: CashPreview;
    try {
      fresh = await previewCashDifference({
        branchId,
        fecha: date,
        countedCash: amount,
        correcting,
      });
    } catch (cause) {
      setNotice(describeError(cause, CASH.closeFailed));
      return;
    }
    setPreview({ counted: amount, data: fresh });
    const found = {
      ...(reason.trim() === '' &&
        fresh.reasonRequired && {
          reason: correcting ? CASH.missingCorrection : CASH.missingReason,
        }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setConfirming(true);
  }

  // El cierre no se edita (una corrección es otro cierre): se confirma con el resumen.
  async function submit() {
    if (submitting.current) return; // doble clic: un solo cierre
    submitting.current = true;
    setSending(true);
    try {
      await closeCash({
        branchId,
        fecha: date,
        countedCash: amount!,
        ...(reason.trim() && { reason: reason.trim() }),
        ...(current && { supersedesId: current.id }),
      });
      onClosed();
    } catch (cause) {
      setNotice(describeError(cause, CASH.closeFailed));
    } finally {
      submitting.current = false;
      setSending(false);
      setConfirming(false);
    }
  }

  return (
    <>
      <Form
        aria-label={correcting ? 'Corregir el cierre de caja' : 'Cerrar caja'}
        className={styles.closeForm}
        submitLabel={correcting ? 'Registrar corrección' : 'Cerrar caja'}
        submitting={sending}
        onSubmit={() => void ask()}
      >
        <Notice tone="danger">{notice}</Notice>
        <Field
          label={CASH.counted}
          inputMode="decimal"
          value={counted}
          error={errors.counted}
          onChange={(e) => setCounted(e.target.value)}
        />
        {difference !== null && <p role="status">{CASH.difference(formatBs(difference))}</p>}
        <Field
          label={CASH.reason}
          value={reason}
          maxLength={500}
          error={errors.reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Form>
      <ConfirmDialog
        open={confirming}
        title={correcting ? CASH.confirmCorrectionTitle : CASH.confirmCloseTitle(date)}
        confirmLabel={correcting ? CASH.confirmCorrectionLabel : CASH.confirmCloseLabel}
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        <p>
          {CASH.confirmSummary(
            formatBs(shown?.countedCash ?? amount ?? '0'),
            formatBs(shown?.expectedCash ?? expectedCash),
            formatBs(difference ?? '0'),
          )}
        </p>
      </ConfirmDialog>
    </>
  );
}
