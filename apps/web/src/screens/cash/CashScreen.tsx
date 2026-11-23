import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@sisrep/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  type CashCloseRecord,
  closeCash,
  type DailyReport,
  fetchDailyReport,
} from '../../api/admin';
import type { Me, PaymentMethod } from '../../api/counter';
import { formatBs } from '../../counter/format';
import { canCloseCash, canSeeCost, cashAmount } from '../../counter/rules';
import { Button } from '../../design/Button';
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
      setNotice(describeError(cause, 'No se pudo cargar el reporte.'));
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
        submitLabel="Ver reporte"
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
          <p className={styles.help}>
            El reporte solo lee. El cierre de caja se registra aparte y no se puede editar.
          </p>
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
              <caption className={styles.caption}>Caja por forma de pago</caption>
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
              Efectivo esperado en caja: {formatBs(report.cashClose.expectedCash)}
            </p>
            <p className={styles.help}>
              Solo las devoluciones reintegradas en efectivo se restan del efectivo esperado.
            </p>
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
              <p role="status">No hubo ventas ese día.</p>
            ) : (
              <table className={styles.table}>
                <caption className={styles.caption}>Ventas del día</caption>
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

const toCents = (text: string) => Math.round(Number(text) * 100);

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
  const amount = cashAmount(counted);
  // Solo para mostrar: la diferencia que vale es la que calcula la API al cerrar.
  const difference = amount === null ? null : (toCents(amount) - toCents(expectedCash)) / 100;
  const correcting = current !== null;

  if (!open) {
    return (
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Corregir cierre
        </Button>
      </div>
    );
  }

  async function submit() {
    setNotice('');
    const found = {
      ...(amount === null && { counted: 'Escribe el efectivo contado, con hasta 2 decimales.' }),
      ...(reason.trim() === '' &&
        (correcting || (difference !== null && difference !== 0)) && {
          reason: correcting
            ? 'Escribe por qué se corrige el cierre.'
            : 'Hay diferencia: escribe el motivo.',
        }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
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
      setNotice(describeError(cause, 'No se pudo cerrar la caja.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label={correcting ? 'Corregir el cierre de caja' : 'Cerrar caja'}
      className={styles.closeForm}
      submitLabel={correcting ? 'Registrar corrección' : 'Cerrar caja'}
      submitting={sending}
      onSubmit={() => void submit()}
    >
      <Notice tone="danger">{notice}</Notice>
      <Field
        label="Efectivo contado (Bs)"
        inputMode="decimal"
        value={counted}
        error={errors.counted}
        onChange={(e) => setCounted(e.target.value)}
      />
      {difference !== null && (
        <p role="status">{`Diferencia con lo esperado: ${formatBs(difference.toFixed(2))}.`}</p>
      )}
      <Field
        label="Motivo del cierre (obligatorio si hay diferencia)"
        value={reason}
        maxLength={500}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </Form>
  );
}
