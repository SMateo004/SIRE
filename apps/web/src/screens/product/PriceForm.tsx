import { useEffect, useState } from 'react';
import { fetchPrice, type PriceAssessment, previewPrice, setPrice } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { PRICE, PRODUCT } from '../../copy/glossary';
import { formatBs, formatPrice } from '../../counter/format';
import { moneyInput, rateToPercent } from '../../counter/rules';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { describeError } from './describe-error';
import styles from './ProductScreen.module.css';

/** Espera antes de pedir el margen mientras se escribe el precio. */
const PREVIEW_DELAY_MS = 300;

const percent = (rate: string) => `${rateToPercent(rate).replace('.', ',')} %`;

const belowBranches = (assessment: PriceAssessment) =>
  assessment.branches
    .filter((b) => b.belowMinimum)
    .map((b) => b.branchName)
    .join(', ');

/**
 * Precio de venta aprobado (F13, precio.editar): el dueño lo fija después de conocer el costo. Va
 * aparte de la edición del producto porque es otra ruta, con su historial y su auditoría. Mientras se
 * escribe, la API calcula el margen en cada sucursal con costo (la fórmula de la venta); bajo el
 * mínimo avisa y, al aprobar, pide confirmar (decisión del 2026-12-03, PLAN.md §1).
 */
export function PriceForm({
  productId,
  canSeeMargin,
}: {
  productId: string;
  /** Sin margen.ver la API no da la vista previa (sería un oráculo del costo): solo avisa al aprobar. */
  canSeeMargin: boolean;
}) {
  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  const [price, setPriceText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [assessment, setAssessment] = useState<PriceAssessment | null>(null);
  const [previewNotice, setPreviewNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const typed = moneyInput(price);

  useEffect(() => {
    let mounted = true;
    fetchPrice(productId).then(
      ({ current }) => mounted && setCurrent(current?.price ?? null),
      () => mounted && setNotice(PRICE.loadFailed),
    );
    return () => {
      mounted = false;
    };
  }, [productId]);

  useEffect(() => {
    setAssessment(null);
    setPreviewNotice('');
    if (typed === null || !canSeeMargin) return;
    let mounted = true;
    const timer = setTimeout(() => {
      previewPrice(productId, typed).then(
        (found) => mounted && setAssessment(found),
        () => mounted && setPreviewNotice(PRICE.previewFailed),
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [productId, typed, canSeeMargin]);

  function submit() {
    if (typed === null) {
      setError(PRICE.fieldError);
      return;
    }
    setError('');
    setNotice('');
    if (assessment?.belowMinimum) {
      setConfirming(true);
      return;
    }
    void save(false);
  }

  async function save(confirmBelowMinimum: boolean) {
    setConfirming(false);
    setSending(true);
    try {
      const saved = await setPrice(productId, {
        price: typed!,
        ...(reason.trim() !== '' && { reason: reason.trim() }),
        ...(confirmBelowMinimum && { confirmBelowMinimum: true }),
      });
      setCurrent(saved.price);
      setPriceText('');
      setReason('');
    } catch (cause) {
      // El costo pudo cambiar entre la vista previa y el envío: la API avisa y se pide confirmar.
      if (cause instanceof ApiError && cause.code === 'PRICE_BELOW_MINIMUM') {
        if (canSeeMargin) {
          setAssessment(await previewPrice(productId, typed!).catch(() => assessment));
        }
        setConfirming(true);
      } else {
        setNotice(describeError(cause, PRICE.saveFailed));
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label={PRICE.title}
      className={styles.price}
      onSubmit={submit}
      submitLabel={PRICE.submit}
      submitting={sending}
    >
      <h2 className={styles.subtitle}>{PRICE.title}</h2>
      {current === null && <p>{PRICE.none}</p>}
      {current && <p role="status">{PRODUCT.currentPrice(formatPrice(current))}</p>}
      <div className={styles.grid}>
        <Field
          label={PRICE.field}
          inputMode="decimal"
          value={price}
          error={error}
          onChange={(event) => setPriceText(event.target.value)}
        />
        <Field
          label={PRICE.reason}
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {assessment && (
        <section aria-label={PRICE.marginsTitle}>
          <h3 className={styles.subtitle}>{PRICE.marginsTitle}</h3>
          {assessment.branches.length === 0 ? (
            <p className={styles.help}>{PRICE.noCost}</p>
          ) : (
            <ul>
              {assessment.branches.map((b) => (
                <li key={b.branchId}>
                  {PRICE.branchLine({
                    branch: b.branchName,
                    cost: b.unitCost && formatBs(b.unitCost, 4),
                    margin: b.margin && percent(b.margin),
                    minimum: b.minMargin ? percent(b.minMargin) : undefined,
                  })}
                  {b.belowMinimum && <strong>{` · ${PRICE.belowTag}`}</strong>}
                </li>
              ))}
            </ul>
          )}
          {assessment.belowMinimum && (
            <Notice tone="warning">{PRICE.belowNotice(belowBranches(assessment))}</Notice>
          )}
        </section>
      )}
      {previewNotice && <p className={styles.help}>{previewNotice}</p>}
      <Notice tone="danger">{notice}</Notice>
      <ConfirmDialog
        open={confirming}
        title={PRICE.confirmTitle}
        confirmLabel={PRICE.confirmLabel}
        sending={sending}
        onConfirm={() => void save(true)}
        onCancel={() => setConfirming(false)}
      >
        <p>
          {PRICE.confirmBody(
            formatPrice(typed ?? '0'),
            assessment ? belowBranches(assessment) : 'alguna sucursal',
          )}
        </p>
      </ConfirmDialog>
    </Form>
  );
}
