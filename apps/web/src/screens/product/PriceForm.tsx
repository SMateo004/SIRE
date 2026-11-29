import { useEffect, useState } from 'react';
import { fetchPrice, setPrice } from '../../api/counter';
import { formatBs } from '../../counter/format';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { describeError } from './describe-error';
import styles from './ProductScreen.module.css';

const PRICE = /^\d{1,14}(\.\d{1,4})?$/;

/**
 * Precio de venta aprobado (F13, precio.editar): el dueño lo fija después de conocer el costo. Va
 * aparte de la edición del producto porque es otra ruta, con su historial y su auditoría.
 */
export function PriceForm({ productId }: { productId: string }) {
  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  const [price, setPriceText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let mounted = true;
    fetchPrice(productId).then(
      ({ current }) => mounted && setCurrent(current?.price ?? null),
      () => mounted && setNotice('No se pudo cargar el precio vigente.'),
    );
    return () => {
      mounted = false;
    };
  }, [productId]);

  async function submit() {
    const text = price.trim();
    if (!PRICE.test(text) || Number(text) === 0) {
      setError('Precio mayor que 0, con punto decimal y hasta 4 decimales.');
      return;
    }
    setError('');
    setNotice('');
    setSending(true);
    try {
      const saved = await setPrice(productId, {
        price: text,
        ...(reason.trim() !== '' && { reason: reason.trim() }),
      });
      setCurrent(saved.price);
      setPriceText('');
      setReason('');
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo aprobar el precio.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Precio de venta"
      className={styles.price}
      onSubmit={() => void submit()}
      submitLabel="Aprobar precio"
      submitting={sending}
    >
      <h2 className={styles.subtitle}>Precio de venta</h2>
      {current === null && <p>Sin precio aprobado: el producto no se puede vender.</p>}
      {current && <p role="status">Precio vigente: {formatBs(current)}.</p>}
      <div className={styles.grid}>
        <Field
          label="Precio nuevo (Bs)"
          inputMode="decimal"
          value={price}
          error={error}
          onChange={(event) => setPriceText(event.target.value)}
        />
        <Field
          label="Motivo del precio (opcional)"
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <Notice tone="danger">{notice}</Notice>
    </Form>
  );
}
