import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@sisrep/shared';
import { useCallback, useEffect, useState } from 'react';
import { type DailyReport, fetchDailyReport } from '../../api/admin';
import type { Me, PaymentMethod } from '../../api/counter';
import { formatBs } from '../../counter/format';
import { canSeeCost } from '../../counter/rules';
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
 * Ventas del día y cierre de caja de una sucursal: solo lectura (GET /reportes/ventas-del-dia). No
 * registra el cierre [SUPUESTO MW-13]. El costo se muestra solo con producto.ver_costo.
 */
function Cash({ me }: { me: Me }) {
  const [date, setDate] = useState(todayInBolivia);
  const [branchId, setBranchId] = useState(me.activeBranchId ?? me.branches[0]?.id ?? '');
  const [report, setReport] = useState<DailyReport | null>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const showCost = canSeeCost(me.permissions);

  const load = useCallback(async (day: string, branch: string) => {
    setLoading(true);
    setNotice('');
    try {
      setReport(await fetchDailyReport(day, branch || null));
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
          <p className={styles.help}>Solo lectura: el reporte no registra ni cierra nada.</p>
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
