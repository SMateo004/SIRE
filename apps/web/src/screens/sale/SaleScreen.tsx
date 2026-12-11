import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { createQuote, createSale } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatBs } from '../../counter/format';
import { saleOutcome, type SaleOutcome } from '../../counter/rules';
import { EMPTY, SALE, SHORTCUTS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { EmptyState } from '../../design/EmptyState';
import { Notice } from '../../design/Notice';
import {
  belowMarginMessage,
  EMPTY_PAYMENT,
  type Payment,
  PaymentFields,
  paymentBody,
  ReasonDialog,
} from '../counter/Charge';
import { CounterLayout } from '../counter/CounterLayout';
import { estimatedTotal, LinesTable, useLines } from '../counter/Lines';
import { ProductPicker } from '../counter/ProductPicker';
import styles from './SaleScreen.module.css';

export const NEEDS_ADMIN_MESSAGE =
  'La venta queda bajo el margen mínimo y necesita la autorización de un administrador. Guárdala como cotización: un administrador la convierte en venta desde su sesión.';

export function SaleScreen() {
  return (
    <CounterLayout
      path="/venta"
      needsBranch
      shortcuts={[SHORTCUTS.addPart, SHORTCUTS.move, SHORTCUTS.charge]}
    >
      {() => <QuickSale />}
    </CounterLayout>
  );
}

type Message = { tone: 'success' | 'warning' | 'danger'; text: string } | null;

/**
 * Venta rápida por teclado (FLUJOS.md §5): Enter busca y agrega, F9 cobra. La alerta de margen sale
 * de la respuesta de la API (CLAUDE.md §3); la web no calcula el margen.
 */
function QuickSale() {
  const navigate = useNavigate();
  const { lines, add, setQuantity, remove, clear } = useLines();
  const [payment, setPayment] = useState<Payment>(EMPTY_PAYMENT);
  const [message, setMessage] = useState<Message>(null);
  const [needsAdmin, setNeedsAdmin] = useState(false);
  const [askReason, setAskReason] = useState(false);
  const [sending, setSending] = useState(false);
  const total = estimatedTotal(lines);

  async function charge(authorization?: { reason: string }) {
    if (sending) return;
    if (lines.length === 0) {
      setMessage({ tone: 'danger', text: 'Agrega al menos un repuesto.' });
      return;
    }
    setMessage(null);
    setNeedsAdmin(false);
    setSending(true);
    let outcome: SaleOutcome;
    let number = 0;
    let change = '0';
    try {
      const sale = await createSale({
        lines: lines.map((l) => ({ productId: l.item.id, quantity: l.quantity })),
        ...paymentBody(payment, total),
        ...(authorization && { belowMarginAuthorization: authorization }),
      });
      ({ number } = sale);
      change = sale.payment.change;
      outcome = saleOutcome({ sale });
    } catch (error) {
      outcome = saleOutcome({ error });
    } finally {
      setSending(false);
    }
    setAskReason(outcome.kind === 'NEEDS_REASON');
    switch (outcome.kind) {
      case 'DONE':
      case 'DONE_BELOW_MARGIN':
        clear();
        setPayment(EMPTY_PAYMENT);
        // La línea desde la que se cobró desaparece: el cursor vuelve al cuadro para el cliente
        // siguiente (guion de la demo, paso 6).
        picker.current?.focus();
        setMessage(
          outcome.kind === 'DONE'
            ? {
                tone: 'success',
                text: `Venta N.º ${number} registrada. Cambio: ${formatBs(change)}.`,
              }
            : { tone: 'warning', text: belowMarginMessage(number) },
        );
        break;
      case 'NEEDS_ADMIN':
        setNeedsAdmin(true);
        setMessage({ tone: 'danger', text: NEEDS_ADMIN_MESSAGE });
        break;
      case 'ERROR':
        setMessage({ tone: 'danger', text: outcome.message });
        break;
      case 'NEEDS_REASON':
    }
  }

  const picker = useRef<HTMLInputElement>(null);

  // F9 cobra desde cualquier lugar de la pantalla.
  const chargeRef = useRef(charge);
  chargeRef.current = charge;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'F9') return;
      event.preventDefault();
      void chargeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  async function saveAsQuote() {
    setSending(true);
    try {
      const quote = await createQuote(
        lines.map((l) => ({ productId: l.item.id, quantity: l.quantity })),
      );
      await navigate({ to: '/cotizacion', search: { id: quote.id } });
    } catch (error) {
      setMessage({
        tone: 'danger',
        text: error instanceof ApiError ? error.message : 'No se pudo guardar la cotización.',
      });
      setSending(false);
    }
  }

  return (
    <div className={styles.screen}>
      <div className={styles.build}>
        <ProductPicker label="Agregar repuesto" onPick={add} autoFocus inputRef={picker} />
        {lines.length > 0 ? (
          <LinesTable
            caption="Líneas de la venta"
            lines={lines}
            onQuantity={setQuantity}
            onRemove={remove}
          />
        ) : (
          <EmptySale />
        )}
      </div>
      {/* El cobro a la derecha: total, pago, avisos y «Cobrar» siempre a la vista. */}
      <section className={styles.charge} aria-label="Cobro">
        <p className={styles.total}>
          <span className={styles.totalLabel}>{SALE.total}</span>
          <span className={styles.totalAmount}>{formatBs(total)}</span>
        </p>
        <PaymentFields payment={payment} total={total} onChange={setPayment} />
        <Notice tone={message?.tone ?? 'danger'}>{message?.text}</Notice>
        <div className={styles.actions}>
          <Button
            className={styles.chargeButton}
            loading={sending && !askReason}
            onClick={() => void charge()}
          >
            Cobrar (F9)
          </Button>
          {needsAdmin && (
            <Button variant="secondary" loading={sending} onClick={() => void saveAsQuote()}>
              Guardar como cotización
            </Button>
          )}
        </div>
      </section>
      <ReasonDialog
        open={askReason}
        sending={sending}
        onClose={() => setAskReason(false)}
        onConfirm={(reason) => void charge({ reason })}
      />
    </div>
  );
}

/** Estado vacío: qué hacer para armar la venta, sin tocar el mouse. */
function EmptySale() {
  return (
    <EmptyState title={EMPTY.sale.title} hint={EMPTY.sale.hint}>
      <ol className={styles.steps}>
        {EMPTY.sale.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </EmptyState>
  );
}
