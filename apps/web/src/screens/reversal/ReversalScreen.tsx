import { ConfirmDialog } from '../../design/ConfirmDialog';
import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE, REASON_MIN_LENGTH } from '@sisrep/shared';
import { RULES } from '../../copy/glossary';
import { useId, useState } from 'react';
import { ApiError } from '../../api/errors';
import {
  fetchSaleByNumber,
  type Me,
  PAYMENT_METHODS,
  type PaymentMethod,
  returnSale,
  type SaleDetail,
  voidSale,
} from '../../api/counter';
import { formatBs } from '../../counter/format';
import { canReturnSale, canVoidSale, returnableByLine } from '../../counter/rules';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { PAYMENT_LABELS } from '../counter/Charge';
import { CounterLayout } from '../counter/CounterLayout';
import { describeError } from '../product/describe-error';
import styles from './ReversalScreen.module.css';

export function ReversalScreen() {
  return <CounterLayout path="/ventas">{(me) => <Reversal me={me} />}</CounterLayout>;
}

const dateTime = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: 'short',
  timeStyle: 'short',
  hourCycle: 'h23',
  timeZone: DEFAULT_TIME_ZONE,
});
const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

type Message = { tone: 'success' | 'danger'; text: string } | null;

/**
 * Anular o devolver una venta (FLUJOS F8). Se busca por número; la venta nunca se borra: se anula o
 * se devuelve con motivo y movimiento inverso en el kardex. Quien hace cumplir permisos y reglas es
 * la API: la pantalla solo muestra lo que el usuario puede intentar.
 */
function Reversal({ me }: { me: Me }) {
  const [number, setNumber] = useState('');
  const [numberError, setNumberError] = useState('');
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [searching, setSearching] = useState(false);
  const mayVoid = canVoidSale(me.permissions);
  const mayReturn = canReturnSale(me.permissions);

  async function search() {
    const value = Number(number.trim());
    if (!Number.isInteger(value) || value < 1) {
      setNumberError('Escribe el número de la venta, por ejemplo 15.');
      return;
    }
    setNumberError('');
    setMessage(null);
    setSearching(true);
    try {
      setSale(await fetchSaleByNumber(value));
    } catch (error) {
      setSale(null);
      setMessage({
        tone: 'danger',
        text:
          error instanceof ApiError && error.status === 404
            ? `No hay una venta N.º ${value} en tus sucursales.`
            : describeError(error, 'No se pudo buscar la venta.'),
      });
    } finally {
      setSearching(false);
    }
  }

  function done(updated: SaleDetail, text: string) {
    setSale(updated);
    setMessage({ tone: 'success', text });
  }

  return (
    <div className={styles.screen}>
      <Form
        aria-label="Buscar venta"
        className={styles.search}
        onSubmit={() => void search()}
        submitLabel="Buscar venta"
        submitting={searching}
      >
        <Field
          label="N.º de venta"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={number}
          error={numberError}
          onChange={(event) => setNumber(event.target.value)}
        />
      </Form>
      <Notice tone={message?.tone ?? 'danger'}>{message?.text}</Notice>
      {sale && (
        <>
          <SaleSummary sale={sale} />
          {sale.status === 'COMPLETED' && mayReturn && (
            <ReturnForm
              key={`${sale.id}-${sale.returns.length}`}
              sale={sale}
              onDone={(updated, total) =>
                done(updated, `Devolución registrada: ${formatBs(total)} a reintegrar.`)
              }
              onError={(text) => setMessage({ tone: 'danger', text })}
            />
          )}
          {sale.status === 'COMPLETED' && mayVoid && (
            <VoidForm
              key={`void-${sale.id}`}
              sale={sale}
              onDone={(updated) => done(updated, `Venta N.º ${updated.number} anulada.`)}
              onError={(text) => setMessage({ tone: 'danger', text })}
            />
          )}
        </>
      )}
    </div>
  );
}

function SaleSummary({ sale }: { sale: SaleDetail }) {
  const titleId = useId();
  const returnable = returnableByLine(sale);
  return (
    <article className={styles.sale} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.subtitle}>
        Venta N.º {sale.number}
      </h2>
      <p>
        {formatDateTime(sale.createdAt)} · {PAYMENT_LABELS[sale.payment.method]} · Total{' '}
        {formatBs(sale.totals.total)}
      </p>
      {sale.status === 'VOIDED' ? (
        <p className={styles.voided}>
          Anulada{sale.voided ? `: ${sale.voided.reason}` : ''}. No admite devoluciones.
        </p>
      ) : (
        <p>Completada.</p>
      )}
      <table>
        <caption>Repuestos de la venta</caption>
        <thead>
          <tr>
            <th scope="col">Repuesto</th>
            <th scope="col">Vendidos</th>
            <th scope="col">Devueltos</th>
            <th scope="col">Precio</th>
            <th scope="col">Importe</th>
          </tr>
        </thead>
        <tbody>
          {sale.lines.map((line) => (
            <tr key={line.id}>
              <td>
                {line.name}
                <span className={styles.sku}>{line.sku}</span>
              </td>
              <td>{line.quantity}</td>
              <td>{line.quantity - (returnable.get(line.id) ?? 0)}</td>
              <td>{formatBs(line.unitPrice)}</td>
              <td>{formatBs(line.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sale.returns.length > 0 && (
        <ul aria-label="Devoluciones de la venta" className={styles.returns}>
          {sale.returns.map((ret) => (
            <li key={ret.id}>
              {formatDateTime(ret.createdAt)} · {formatBs(ret.refundTotal)} en{' '}
              {PAYMENT_LABELS[ret.refundMethod].toLowerCase()} · {ret.reason}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function ReturnForm(props: {
  sale: SaleDetail;
  onDone: (sale: SaleDetail, refundTotal: string) => void;
  onError: (text: string) => void;
}) {
  const { sale } = props;
  const returnable = returnableByLine(sale);
  const open = sale.lines.filter((line) => (returnable.get(line.id) ?? 0) > 0);
  const [lineId, setLineId] = useState(open[0]?.id ?? '');
  const [quantity, setQuantity] = useState('1');
  const [method, setMethod] = useState<PaymentMethod>(sale.payment.method);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ quantity?: string; reason?: string }>({});
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  if (open.length === 0) {
    return <p className={styles.help}>Todo lo vendido ya se devolvió.</p>;
  }
  const line = open.find((l) => l.id === lineId) ?? open[0]!;
  const max = returnable.get(line.id) ?? 0;

  const count = Number(quantity.trim());

  function ask() {
    const next: typeof errors = {};
    if (!Number.isInteger(count) || count < 1 || count > max) {
      next.quantity = `Escribe un número entero de 1 a ${max}.`;
    }
    if (reason.trim().length < REASON_MIN_LENGTH)
      next.reason = RULES.reasonTooShort('de la devolución');
    setErrors(next);
    if (next.quantity || next.reason) return;
    setConfirming(true);
  }

  // Una devolución no se deshace (auditoría de flujos admin): se confirma como la anulación.
  async function submit() {
    setSending(true);
    try {
      const updated = await returnSale(sale.id, {
        items: [{ saleItemId: line.id, quantity: count }],
        reason: reason.trim(),
        // Repone en la sucursal de la venta y en la ubicación de la línea (una por sucursal, D-07).
        branchId: sale.branchId,
        locationId: line.locationId,
        refundMethod: method,
      });
      props.onDone(updated, updated.returns.at(-1)?.refundTotal ?? '0');
    } catch (error) {
      props.onError(describeError(error, 'No se pudo registrar la devolución.'));
    } finally {
      setSending(false);
      setConfirming(false);
    }
  }

  return (
    <section className={styles.block} aria-labelledby="devolver">
      <h2 id="devolver" className={styles.subtitle}>
        Devolver
      </h2>
      <p className={styles.help}>
        El repuesto vuelve al stock de la sucursal de la venta, en su ubicación. Se registra con
        motivo y forma de reintegro; solo lo reintegrado en efectivo se resta de la caja.
      </p>
      <Form
        aria-label="Registrar devolución"
        className={styles.fields}
        onSubmit={ask}
        submitLabel="Registrar devolución"
        submitting={sending}
      >
        <Select
          label="Repuesto que se devuelve"
          value={line.id}
          onChange={(event) => setLineId(event.target.value)}
        >
          {open.map((l) => (
            <option key={l.id} value={l.id}>
              {l.sku} · {l.name} (quedan {returnable.get(l.id)})
            </option>
          ))}
        </Select>
        <Field
          label="Cantidad"
          inputMode="numeric"
          autoComplete="off"
          value={quantity}
          error={errors.quantity}
          onChange={(event) => setQuantity(event.target.value)}
        />
        <Select
          label="Forma de reintegro"
          value={method}
          onChange={(event) => setMethod(event.target.value as PaymentMethod)}
        >
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {PAYMENT_LABELS[m]}
            </option>
          ))}
        </Select>
        <Field
          label="Motivo de la devolución"
          maxLength={500}
          value={reason}
          error={errors.reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Form>
      <ConfirmDialog
        open={confirming}
        title={`¿Registrar la devolución de la venta N.º ${sale.number}?`}
        confirmLabel="Sí, devolver"
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        <p>
          {count} × {line.name} vuelve al stock de la sucursal de la venta. Reintegro:{' '}
          {PAYMENT_LABELS[method]}. No se puede deshacer.
        </p>
      </ConfirmDialog>
    </section>
  );
}

function VoidForm(props: {
  sale: SaleDetail;
  onDone: (sale: SaleDetail) => void;
  onError: (text: string) => void;
}) {
  const { sale } = props;
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  if (sale.returns.length > 0) {
    return (
      <p className={styles.help}>
        La venta tiene devoluciones: ya no se anula. Registra la devolución de lo que falta.
      </p>
    );
  }

  function ask() {
    if (reason.trim().length < REASON_MIN_LENGTH) {
      setError(RULES.reasonTooShort('de la anulación'));
      return;
    }
    setError('');
    setConfirming(true);
  }

  async function confirm() {
    setSending(true);
    try {
      props.onDone(await voidSale(sale.id, reason.trim()));
    } catch (err) {
      props.onError(describeError(err, 'No se pudo anular la venta.'));
    } finally {
      setSending(false);
      setConfirming(false);
    }
  }

  return (
    <section className={styles.block} aria-labelledby="anular">
      <h2 id="anular" className={styles.subtitle}>
        Anular la venta
      </h2>
      <p className={styles.help}>
        La venta no se borra: queda anulada con su motivo, y todo lo vendido vuelve al stock.
      </p>
      <Form
        aria-label="Anular la venta"
        className={styles.fields}
        onSubmit={ask}
        submitLabel="Anular venta"
      >
        <Field
          label="Motivo de la anulación"
          maxLength={500}
          value={reason}
          error={error}
          onChange={(event) => setReason(event.target.value)}
        />
      </Form>
      <ConfirmDialog
        open={confirming}
        title={`¿Anular la venta N.º ${sale.number}?`}
        confirmLabel="Sí, anular"
        sending={sending}
        onConfirm={() => void confirm()}
        onCancel={() => setConfirming(false)}
      >
        <p>
          Se anula por {formatBs(sale.totals.total)} y lo vendido vuelve al stock. No se puede
          deshacer.
        </p>
      </ConfirmDialog>
    </section>
  );
}
