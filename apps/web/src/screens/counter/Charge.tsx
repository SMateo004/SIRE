import { useState } from 'react';
import { type PaymentMethod, PAYMENT_METHODS } from '../../api/counter';
import { formatAmountInput } from '../../counter/format';
import { cashAmount } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Dialog } from '../../design/Dialog';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Select } from '../../design/Select';
import styles from './Charge.module.css';

// Piezas del cobro, comunes a la venta rápida y a convertir una cotización.

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Efectivo',
  QR: 'QR',
  TRANSFER: 'Transferencia',
  CARD: 'Tarjeta',
};

export const belowMarginMessage = (number: number) =>
  `Atención: la venta N.º ${number} quedó bajo el margen mínimo. Queda registrada para revisión.`;

export interface Payment {
  method: PaymentMethod;
  /** null: todavía igual al total. */
  amount: string | null;
  invoice: string;
}

export const EMPTY_PAYMENT: Payment = { method: 'CASH', amount: null, invoice: '' };

/**
 * El cuerpo de pago de POST /ventas y de convertir: sin tocar el campo, el total exacto; lo escrito
 * viaja con punto («150,50» → «150.50»). Lo que no es un importe viaja tal cual y la API lo rechaza.
 */
export function paymentBody(payment: Payment, total: string) {
  const invoice = payment.invoice.trim();
  const written = payment.amount?.trim();
  return {
    payment: {
      method: payment.method,
      amount: written === undefined ? total : (cashAmount(written) ?? written),
    },
    physicalInvoiceNumber: invoice === '' ? null : invoice,
  };
}

export function PaymentFields(props: {
  payment: Payment;
  total: string;
  onChange: (payment: Payment) => void;
}) {
  const { payment, total, onChange } = props;
  return (
    <div className={styles.payment}>
      <Select
        label="Forma de pago"
        value={payment.method}
        onChange={(event) => onChange({ ...payment, method: event.target.value as PaymentMethod })}
      >
        {PAYMENT_METHODS.map((m) => (
          <option key={m} value={m}>
            {PAYMENT_LABELS[m]}
          </option>
        ))}
      </Select>
      <Field
        label="Monto recibido (Bs)"
        inputMode="decimal"
        value={payment.amount ?? formatAmountInput(total)}
        // Trae el total: seleccionado, lo que se escribe lo reemplaza en vez de agregarse detrás.
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onChange({ ...payment, amount: event.target.value })}
      />
      <Field
        label="N.º de factura física (opcional)"
        value={payment.invoice}
        onChange={(event) => onChange({ ...payment, invoice: event.target.value })}
      />
    </div>
  );
}

/**
 * Interruptor encendido y el usuario tiene venta.bajo_margen: la API pide el motivo (422
 * BELOW_MARGIN_REASON_REQUIRED) y lo guarda en la auditoría.
 */
export function ReasonDialog(props: {
  open: boolean;
  sending: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  function confirm() {
    if (reason.trim() === '') {
      setError('Escribe el motivo.');
      return;
    }
    setError('');
    props.onConfirm(reason.trim());
  }

  return (
    <Dialog open={props.open} onClose={props.onClose} title="Autorizar venta bajo el margen">
      <p>
        La venta queda bajo el margen mínimo. Con tu permiso puedes autorizarla: el motivo queda en
        la auditoría.
      </p>
      <Form onSubmit={confirm} submitLabel="Autorizar y cobrar" submitting={props.sending}>
        <Field
          label="Motivo"
          value={reason}
          error={error}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
        />
      </Form>
      <Button variant="secondary" onClick={props.onClose}>
        Cancelar
      </Button>
    </Dialog>
  );
}
