import { useEffect, useState } from 'react';
import {
  type CategoryWithMargin,
  fetchCategoriesWithMargin,
  fetchExchangeRate,
  fetchMarginSettings,
  fetchTaxes,
  setCategoryMargin,
  setExchangeRate,
  setGlobalMargin,
  setMarginSwitch,
  setTaxes,
} from '../../api/admin';
import type { Me } from '../../api/counter';
import { formatBs } from '../../counter/format';
import { configSections, percentToRate, rateToPercent } from '../../counter/rules';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { describeError } from '../product/describe-error';
import { CounterLayout } from '../counter/CounterLayout';
import styles from './ConfigScreen.module.css';

export function ConfigScreen() {
  return <CounterLayout path="/configuracion">{(me) => <Config me={me} />}</CounterLayout>;
}

const PERCENT_ERROR = 'Margen entre 0 y 99,99 %, con hasta 2 decimales.';
const REASON_ERROR = 'Escribe el motivo del cambio.';

/** "0.2250" → "22,5 %". */
const percentText = (rate: string) => `${rateToPercent(rate).replace('.', ',')} %`;
const percentField = (rate: string | null | undefined) => (rate ? rateToPercent(rate) : '');

/**
 * Configuración que el ADMIN cambia sin tocar código (CLAUDE.md §3). Cada sección aparece solo con
 * el permiso de su ruta (configSections) y la API lo vuelve a exigir.
 */
function Config({ me }: { me: Me }) {
  const sections = configSections(me.permissions);
  return (
    <div className={styles.screen}>
      {sections.margins && <GlobalMargin />}
      {sections.margins && <CategoryMargins />}
      {sections.alertSwitch && <MarginSwitch />}
      {sections.taxes && <TaxesForm />}
      {sections.exchangeRate && <ExchangeRateForm />}
    </div>
  );
}

function useLoad<T>(load: () => Promise<T>, onLoad: (value: T) => void) {
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    load().then(
      (value) => mounted && onLoad(value),
      (cause: unknown) => mounted && setError(describeError(cause, 'No se pudo cargar.')),
    );
    return () => {
      mounted = false;
    };
    // Se carga una vez al montar: load y onLoad son estables para quien llama.
  }, []);
  return error;
}

function GlobalMargin() {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchMarginSettings, (s) => setValue(percentField(s.globalMinMargin)));

  async function save() {
    setDone('');
    const text = value.trim();
    const rate = text === '' ? null : percentToRate(text);
    if (text !== '' && rate === null) return setError(PERCENT_ERROR);
    setError('');
    setSending(true);
    try {
      const saved = await setGlobalMargin(rate);
      setDone(
        saved.globalMinMargin
          ? `Guardado: ${percentText(saved.globalMinMargin)}.`
          : 'Sin margen global.',
      );
    } catch (cause) {
      setError(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Margen mínimo global"
      className={styles.section}
      submitLabel="Guardar margen global"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <h2 className={styles.subtitle}>Margen mínimo global</h2>
      <p className={styles.help}>Vale para los productos sin margen propio ni de su categoría.</p>
      <Notice tone="danger">{loadError}</Notice>
      <Field
        label="Margen mínimo global (%)"
        inputMode="decimal"
        value={value}
        error={error}
        onChange={(event) => setValue(event.target.value)}
      />
      {done && <p role="status">{done}</p>}
    </Form>
  );
}

function CategoryMargins() {
  const [categories, setCategories] = useState<CategoryWithMargin[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchCategoriesWithMargin, (list) => {
    setCategories(list);
    setValues(Object.fromEntries(list.map((c) => [c.id, percentField(c.minMargin)])));
  });

  async function save() {
    setDone('');
    setNotice('');
    const changes: { id: string; rate: string | null }[] = [];
    const found: Record<string, string> = {};
    for (const c of categories) {
      const text = (values[c.id] ?? '').trim();
      const rate = text === '' ? null : percentToRate(text);
      if (text !== '' && rate === null) found[c.id] = PERCENT_ERROR;
      else if (rate !== (c.minMargin ?? null)) changes.push({ id: c.id, rate });
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    if (changes.length === 0) return setDone('No hay cambios.');
    setSending(true);
    try {
      for (const change of changes) {
        const saved = await setCategoryMargin(change.id, change.rate);
        setCategories((before) =>
          before.map((c) => (c.id === change.id ? { ...c, minMargin: saved.minMargin } : c)),
        );
      }
      setDone(changes.length === 1 ? 'Guardado 1 cambio.' : `Guardados ${changes.length} cambios.`);
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Margen mínimo por categoría"
      className={styles.section}
      submitLabel="Guardar márgenes por categoría"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <h2 className={styles.subtitle}>Margen mínimo por categoría</h2>
      <p className={styles.help}>Vacío: la categoría usa el margen global.</p>
      <Notice tone="danger">{loadError || notice}</Notice>
      <div className={styles.grid}>
        {categories.map((c) => (
          <Field
            key={c.id}
            label={`Margen de ${c.name} (%)`}
            inputMode="decimal"
            value={values[c.id] ?? ''}
            error={errors[c.id]}
            onChange={(event) => setValues((before) => ({ ...before, [c.id]: event.target.value }))}
          />
        ))}
      </div>
      {done && <p role="status">{done}</p>}
    </Form>
  );
}

function MarginSwitch() {
  const [enabled, setEnabled] = useState(false);
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchMarginSettings, (s) =>
    setEnabled(s.belowMarginRequiresAuthorization ?? false),
  );

  async function save() {
    setDone('');
    setNotice('');
    setSending(true);
    try {
      const saved = await setMarginSwitch(enabled);
      setDone(
        saved.belowMarginRequiresAuthorization
          ? 'Encendido: hace falta autorizar.'
          : 'Apagado: la venta queda registrada y se alerta.',
      );
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Venta bajo el margen"
      className={styles.section}
      submitLabel="Guardar interruptor"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <h2 className={styles.subtitle}>Venta bajo el margen</h2>
      <Notice tone="danger">{loadError || notice}</Notice>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Vender bajo el margen mínimo pide autorización
      </label>
      <p className={styles.help}>
        Apagado, la venta se registra y se alerta. Encendido, la autoriza quien tiene permiso, con
        motivo.
      </p>
      {done && <p role="status">{done}</p>}
    </Form>
  );
}

function TaxesForm() {
  const [iva, setIva] = useState('');
  const [it, setIt] = useState('');
  const [reason, setReason] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [errors, setErrors] = useState<{ iva?: string; it?: string; reason?: string }>({});
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchTaxes, (t) => {
    setIva(rateToPercent(t.iva));
    setIt(rateToPercent(t.it));
    setIsDefault(t.isDefault);
  });

  async function save() {
    setDone('');
    setNotice('');
    const ivaRate = percentToRate(iva);
    const itRate = percentToRate(it);
    const found = {
      ...(ivaRate === null && { iva: PERCENT_ERROR.replace('Margen', 'Tasa') }),
      ...(itRate === null && { it: PERCENT_ERROR.replace('Margen', 'Tasa') }),
      ...(reason.trim() === '' && { reason: REASON_ERROR }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSending(true);
    try {
      const saved = await setTaxes({ iva: ivaRate!, it: itRate!, reason: reason.trim() });
      setIsDefault(saved.isDefault);
      setReason('');
      setDone(`Guardado: IVA ${percentText(saved.iva)}, IT ${percentText(saved.it)}.`);
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Impuestos"
      className={styles.section}
      submitLabel="Guardar impuestos"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <h2 className={styles.subtitle}>Impuestos</h2>
      <p className={styles.help}>
        Cada venta congela las tasas vigentes. El cambio queda en la auditoría con su motivo.
      </p>
      {isDefault && <p>Valores por defecto (D-04): todavía no se guardaron.</p>}
      <Notice tone="danger">{loadError || notice}</Notice>
      <div className={styles.grid}>
        <Field
          label="IVA (%)"
          inputMode="decimal"
          value={iva}
          error={errors.iva}
          onChange={(e) => setIva(e.target.value)}
        />
        <Field
          label="IT (%)"
          inputMode="decimal"
          value={it}
          error={errors.it}
          onChange={(e) => setIt(e.target.value)}
        />
      </div>
      <Field
        label="Motivo del cambio de impuestos"
        value={reason}
        maxLength={500}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {done && <p role="status">{done}</p>}
    </Form>
  );
}

const RATE = /^\d{1,4}(\.\d{1,4})?$/;

function ExchangeRateForm() {
  const [current, setCurrent] = useState<string | null>(null);
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ rate?: string; reason?: string }>({});
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchExchangeRate, (r) => setCurrent(r.rate));

  async function save() {
    setNotice('');
    const text = rate.trim();
    const found = {
      ...((!RATE.test(text) || Number(text) === 0) && {
        rate: 'Bolivianos por dólar mayor que 0, con hasta 4 decimales.',
      }),
      ...(reason.trim() === '' && { reason: REASON_ERROR }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSending(true);
    try {
      const saved = await setExchangeRate({ rate: text, reason: reason.trim() });
      setCurrent(saved.rate);
      setRate('');
      setReason('');
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Tipo de cambio de referencia"
      className={styles.section}
      submitLabel="Guardar tipo de cambio"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <h2 className={styles.subtitle}>Tipo de cambio de referencia</h2>
      <p className={styles.help}>Solo de referencia: ningún cálculo lo usa todavía.</p>
      <p role="status">
        {current ? `Vigente: ${formatBs(current, 4)} por dólar.` : 'Sin tipo de cambio cargado.'}
      </p>
      <Notice tone="danger">{loadError || notice}</Notice>
      <div className={styles.grid}>
        <Field
          label="Bolivianos por 1 USD"
          inputMode="decimal"
          value={rate}
          error={errors.rate}
          onChange={(e) => setRate(e.target.value)}
        />
        <Field
          label="Motivo del tipo de cambio"
          value={reason}
          maxLength={500}
          error={errors.reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Form>
  );
}
