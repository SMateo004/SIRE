import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@sisrep/shared';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useId, useState } from 'react';
import { convertQuote, createQuote, fetchQuote, listQuotes, type Quote } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatBs } from '../../counter/format';
import { saleOutcome, type SaleOutcome } from '../../counter/rules';
import { EMPTY, SHORTCUTS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { EmptyState } from '../../design/EmptyState';
import { Notice } from '../../design/Notice';
import { ShortcutBar } from '../../design/ShortcutBar';
import { useShortcuts } from '../../design/useShortcuts';
import {
  belowMarginMessage,
  EMPTY_PAYMENT,
  type Payment,
  PaymentFields,
  paymentBody,
  ReasonDialog,
} from '../counter/Charge';
import { CounterLayout } from '../counter/CounterLayout';
import { LinesTable, useLines } from '../counter/Lines';
import { ProductPicker } from '../counter/ProductPicker';
import styles from './QuoteScreen.module.css';

export function QuoteScreen() {
  return (
    <CounterLayout path="/cotizacion" needsBranch>
      {() => <Quotes />}
    </CounterLayout>
  );
}

const date = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: DEFAULT_TIME_ZONE,
});
const formatDate = (iso: string) => date.format(new Date(iso));

function Quotes() {
  const { id }: { id?: string } = useSearch({ strict: false });
  return id ? <QuoteView key={id} id={id} /> : <NewQuote />;
}

function NewQuote() {
  const navigate = useNavigate();
  const { lines, add, setQuantity, remove } = useLines();
  const [recent, setRecent] = useState<Quote[]>([]);
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let mounted = true;
    listQuotes().then(
      ({ items }) => mounted && setRecent(items),
      () => mounted && setNotice('No se pudieron cargar las cotizaciones de la sucursal.'),
    );
    return () => {
      mounted = false;
    };
  }, []);

  const open = (id: string) => void navigate({ to: '/cotizacion', search: { id } });

  async function save() {
    if (lines.length === 0) {
      setNotice('Agrega al menos un repuesto.');
      return;
    }
    setNotice('');
    setSending(true);
    try {
      const quote = await createQuote(
        lines.map((l) => ({ productId: l.item.id, quantity: l.quantity })),
      );
      open(quote.id);
    } catch (error) {
      setNotice(error instanceof ApiError ? error.message : 'No se pudo guardar la cotización.');
      setSending(false);
    }
  }

  // F9 guarda, como F9 cobra en la venta: la misma tecla para terminar.
  useShortcuts({ F9: () => void save() }, !sending);

  return (
    <div className={styles.screen}>
      <ShortcutBar
        label={SHORTCUTS.bar}
        hints={[SHORTCUTS.addPart, SHORTCUTS.move, SHORTCUTS.saveQuote]}
      />
      <ProductPicker label="Agregar repuesto" onPick={add} autoFocus />
      {lines.length > 0 ? (
        <LinesTable
          caption="Líneas de la cotización"
          lines={lines}
          onQuantity={setQuantity}
          onRemove={remove}
        />
      ) : (
        <EmptyState title={EMPTY.quote.title} hint={EMPTY.quote.hint} />
      )}
      <Notice tone="danger">{notice}</Notice>
      <div>
        <Button loading={sending} onClick={() => void save()}>
          Guardar cotización
        </Button>
      </div>
      {recent.length > 0 && (
        <section className={styles.recent} aria-labelledby="recientes">
          <h2 id="recientes" className={styles.subtitle}>
            Cotizaciones de la sucursal
          </h2>
          <ul aria-label="Cotizaciones de la sucursal" className={styles.list}>
            {recent.map((q) => (
              <li key={q.id} className={styles.row}>
                <span>
                  N.º {q.number} · {formatDate(q.createdAt)} · {formatBs(q.totals.total)} ·{' '}
                  {q.status === 'OPEN' ? 'Abierta' : 'Convertida'}
                </span>
                <Button variant="secondary" onClick={() => open(q.id)}>
                  Abrir N.º {q.number}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type Message = { tone: 'success' | 'warning' | 'danger'; text: string } | null;

/** Vista imprimible y, si sigue abierta, conversión en venta (con autorización si hace falta). */
function QuoteView({ id }: { id: string }) {
  const navigate = useNavigate();
  const titleId = useId();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [payment, setPayment] = useState<Payment>(EMPTY_PAYMENT);
  const [message, setMessage] = useState<Message>(null);
  const [askReason, setAskReason] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setQuote(await fetchQuote(id));
    } catch (error) {
      setMessage({
        tone: 'danger',
        text: error instanceof ApiError ? error.message : 'No se pudo cargar la cotización.',
      });
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function convert(authorization?: { reason: string }) {
    if (!quote) return;
    setMessage(null);
    setSending(true);
    let outcome: SaleOutcome;
    let number = 0;
    try {
      const sale = await convertQuote(quote.id, {
        ...paymentBody(payment, quote.totals.total),
        ...(authorization && { belowMarginAuthorization: authorization }),
      });
      number = sale.number;
      outcome = saleOutcome({ sale });
    } catch (error) {
      outcome = saleOutcome({ error });
    } finally {
      setSending(false);
    }
    setAskReason(outcome.kind === 'NEEDS_REASON');
    switch (outcome.kind) {
      case 'DONE':
        setMessage({ tone: 'success', text: `Venta N.º ${number} registrada.` });
        await load();
        break;
      case 'DONE_BELOW_MARGIN':
        setMessage({ tone: 'warning', text: belowMarginMessage(number) });
        await load();
        break;
      case 'NEEDS_ADMIN':
        setMessage({
          tone: 'danger',
          text: `La cotización N.º ${quote.number} queda bajo el margen mínimo: pide a un administrador que la convierta en venta desde su sesión.`,
        });
        break;
      case 'ERROR':
        setMessage({ tone: 'danger', text: outcome.message });
        break;
      case 'NEEDS_REASON':
    }
  }

  return (
    <div className={styles.screen}>
      <Notice tone={message?.tone ?? 'danger'}>{message?.text}</Notice>
      {quote && (
        <>
          <article className={styles.document} aria-labelledby={titleId}>
            <h2 id={titleId} className={styles.subtitle}>
              Cotización N.º {quote.number}
            </h2>
            <p>Fecha: {formatDate(quote.createdAt)}.</p>
            <p>Válida hasta el {formatDate(quote.validUntil)}.</p>
            <table>
              <thead>
                <tr>
                  <th scope="col">Repuesto</th>
                  <th scope="col">Cantidad</th>
                  <th scope="col">Precio unitario</th>
                  <th scope="col">Importe</th>
                </tr>
              </thead>
              <tbody>
                {quote.lines.map((l) => (
                  <tr key={l.productId}>
                    <td>
                      {l.name}
                      <span className={styles.sku}>{l.sku}</span>
                    </td>
                    <td>{l.quantity}</td>
                    <td>{formatBs(l.unitPrice)}</td>
                    <td>{formatBs(l.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={styles.total}>Total: {formatBs(quote.totals.total)}</p>
            <p className={styles.note}>Precios en bolivianos. No es una factura.</p>
          </article>
          <div className={styles.actions}>
            <Button onClick={() => window.print()}>Imprimir</Button>
            <Button variant="secondary" onClick={() => void navigate({ to: '/cotizacion' })}>
              Nueva cotización
            </Button>
          </div>
          {quote.status === 'OPEN' ? (
            <section className={styles.convert} aria-labelledby="convertir">
              <h2 id="convertir" className={styles.subtitle}>
                Convertir en venta
              </h2>
              <PaymentFields payment={payment} total={quote.totals.total} onChange={setPayment} />
              <div>
                <Button loading={sending && !askReason} onClick={() => void convert()}>
                  Convertir en venta
                </Button>
              </div>
            </section>
          ) : (
            <p className={styles.noPrint}>Ya se convirtió en venta.</p>
          )}
          <ReasonDialog
            open={askReason}
            sending={sending}
            onClose={() => setAskReason(false)}
            onConfirm={(reason) => void convert({ reason })}
          />
        </>
      )}
    </div>
  );
}
