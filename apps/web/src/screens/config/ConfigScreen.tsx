import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@sisrep/shared';
import { useEffect, useRef, useState } from 'react';
import {
  cancelScheduledTaxes,
  type CategoryWithMargin,
  fetchCategoriesWithMargin,
  fetchExchangeRate,
  fetchMarginSettings,
  fetchRules,
  fetchTaxes,
  setCategoryMargin,
  setExchangeRate,
  setGlobalMargin,
  setMarginSwitch,
  setRule,
  type RuleSetting,
  setTaxes,
  type Taxes,
} from '../../api/admin';
import type { Me } from '../../api/counter';
import { formatBs } from '../../counter/format';
import {
  boliviaLocalToIso,
  configSections,
  percentToRate,
  rateToPercent,
} from '../../counter/rules';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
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
      {sections.margins && <MarginGuide />}
      {sections.margins && <GlobalMargin />}
      {sections.margins && <CategoryMargins />}
      {sections.alertSwitch && <MarginSwitch />}
      {sections.taxes && <TaxesForm />}
      {sections.rules && <RulesForm />}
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

/**
 * Valor de un campo que llega de la API. La carga no pisa lo que el usuario ya editó: si escribe
 * antes de que termine, se queda lo suyo (si no, guardaría un valor que no escribió).
 */
function useLoadedValue<T>(initial: T) {
  const [value, setValue] = useState(initial);
  const edited = useRef(false);
  return {
    value,
    edit(next: T) {
      edited.current = true;
      setValue(next);
    },
    load(next: T) {
      if (!edited.current) setValue(next);
    },
  };
}

/**
 * Qué margen mínimo vale para cada producto: hay tres niveles y manda el más específico (CLAUDE.md
 * §3, ADR-017). La API resuelve lo mismo al vender; esto solo lo explica.
 */
function MarginGuide() {
  return (
    <section aria-labelledby="margen-guia" className={styles.section}>
      <h2 id="margen-guia" className={styles.subtitle}>
        Cómo se elige el margen mínimo
      </h2>
      <p className={styles.help}>
        El margen es lo que queda del precio después de los impuestos (IVA e IT) y del costo, como
        porcentaje del precio. Al vender, si queda por debajo del mínimo, sale la alerta de margen.
      </p>
      <p>Cada producto usa un solo mínimo. Manda el primero que exista, en este orden:</p>
      <ol className={styles.levels}>
        <li>
          <strong>Margen propio del producto.</strong> Se pone en Productos, en la ficha del
          producto. Si lo tiene, manda sobre los otros dos.
        </li>
        <li>
          <strong>Margen de la categoría.</strong> Se pone aquí abajo. Vale para los productos de
          esa categoría que no tienen margen propio.
        </li>
        <li>
          <strong>Margen global.</strong> Se pone aquí abajo. Vale para todos los demás productos.
        </li>
      </ol>
      <p className={styles.help}>
        Ejemplo: global 20 %, categoría Filtros 25 % y un filtro con margen propio de 30 %. Ese
        filtro usa 30 %; los demás filtros, 25 %; el resto de los productos, 20 %.
      </p>
    </section>
  );
}

function GlobalMargin() {
  const margin = useLoadedValue('');
  const value = margin.value;
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchMarginSettings, (s) =>
    margin.load(percentField(s.globalMinMargin)),
  );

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
      <p className={styles.help}>
        Nivel 3: vale para los productos sin margen propio y cuya categoría no tiene margen.
      </p>
      <Notice tone="danger">{loadError}</Notice>
      <Field
        label="Margen mínimo global (%)"
        inputMode="decimal"
        value={value}
        error={error}
        onChange={(event) => margin.edit(event.target.value)}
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
    // Lo que el usuario ya editó gana sobre lo cargado.
    setValues((edited) => ({
      ...Object.fromEntries(list.map((c) => [c.id, percentField(c.minMargin)])),
      ...edited,
    }));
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
      <p className={styles.help}>
        Nivel 2: vale para los productos de la categoría sin margen propio. Vacío: la categoría usa
        el margen global.
      </p>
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
  const toggle = useLoadedValue(false);
  const enabled = toggle.value;
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchMarginSettings, (s) =>
    toggle.load(s.belowMarginRequiresAuthorization ?? false),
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
          onChange={(event) => toggle.edit(event.target.checked)}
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

const boliviaDateTime = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: DEFAULT_TIME_ZONE,
});
const whenText = (iso: string) => boliviaDateTime.format(new Date(iso));

/**
 * IVA e IT versionados (ADR-015): cada cambio es una vigencia nueva, desde ya o programada en hora de
 * Bolivia. Hay a lo sumo un cambio programado, que se anula con motivo antes de que empiece.
 */
function TaxesForm() {
  const ivaField = useLoadedValue('');
  const itField = useLoadedValue('');
  const iva = ivaField.value;
  const it = itField.value;
  const [reason, setReason] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [current, setCurrent] = useState<Taxes | null>(null);
  const [errors, setErrors] = useState<{
    iva?: string;
    it?: string;
    reason?: string;
    startsAt?: string;
  }>({});
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const loadError = useLoad(fetchTaxes, (t) => {
    ivaField.load(rateToPercent(t.iva));
    itField.load(rateToPercent(t.it));
    setCurrent(t);
  });

  async function save() {
    setDone('');
    setNotice('');
    const ivaRate = percentToRate(iva);
    const itRate = percentToRate(it);
    const validFrom = startsAt === '' ? null : boliviaLocalToIso(startsAt);
    const found = {
      ...(ivaRate === null && { iva: PERCENT_ERROR.replace('Margen', 'Tasa') }),
      ...(itRate === null && { it: PERCENT_ERROR.replace('Margen', 'Tasa') }),
      ...(reason.trim() === '' && { reason: REASON_ERROR }),
      ...(startsAt !== '' && validFrom === null && { startsAt: 'Fecha y hora inválidas.' }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSending(true);
    try {
      const saved = await setTaxes({
        iva: ivaRate!,
        it: itRate!,
        reason: reason.trim(),
        ...(validFrom && { validFrom }),
      });
      setCurrent(saved);
      setReason('');
      setStartsAt('');
      setDone(
        validFrom && saved.scheduled
          ? `Programado: IVA ${percentText(saved.scheduled.iva)}, IT ${percentText(saved.scheduled.it)} desde ${whenText(saved.scheduled.validFrom)}.`
          : `Guardado: IVA ${percentText(saved.iva)}, IT ${percentText(saved.it)}.`,
      );
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  const form = (
    <Form
      aria-label="Impuestos"
      className={styles.section}
      submitLabel="Guardar impuestos"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <h2 className={styles.subtitle}>Impuestos</h2>
      <p className={styles.help}>
        Cada venta y cotización congela las tasas vigentes en su momento. Cada cambio es una
        vigencia nueva: desde ya o desde la fecha que elijas, nunca hacia atrás. Queda en la
        auditoría con su motivo.
      </p>
      {current?.isDefault && <p>Valores por defecto (D-04): todavía no se guardaron.</p>}
      {current && !current.isDefault && current.validFrom && (
        <p>{`Vigentes desde ${whenText(current.validFrom)}: IVA ${percentText(current.iva)}, IT ${percentText(current.it)}.`}</p>
      )}
      <Notice tone="danger">{loadError || notice}</Notice>
      <div className={styles.grid}>
        <Field
          label="IVA (%)"
          inputMode="decimal"
          value={iva}
          error={errors.iva}
          onChange={(e) => ivaField.edit(e.target.value)}
        />
        <Field
          label="IT (%)"
          inputMode="decimal"
          value={it}
          error={errors.it}
          onChange={(e) => itField.edit(e.target.value)}
        />
      </div>
      <Field
        label="Rige desde (hora de Bolivia; vacío: desde ya)"
        type="datetime-local"
        value={startsAt}
        error={errors.startsAt}
        onChange={(e) => setStartsAt(e.target.value)}
      />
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
  return current?.scheduled ? (
    <>
      {form}
      <ScheduledTaxes scheduled={current.scheduled} onCancelled={(t) => setCurrent(t)} />
    </>
  ) : (
    form
  );
}

function ScheduledTaxes({
  scheduled,
  onCancelled,
}: {
  scheduled: NonNullable<Taxes['scheduled']>;
  onCancelled: (taxes: Taxes) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  async function cancel() {
    setNotice('');
    if (reason.trim() === '') {
      setError(REASON_ERROR);
      return;
    }
    setError('');
    setSending(true);
    try {
      onCancelled(await cancelScheduledTaxes(reason.trim()));
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo anular.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-label="Cambio de impuestos programado" className={styles.section}>
      <p>{`Programado: IVA ${percentText(scheduled.iva)}, IT ${percentText(scheduled.it)} desde ${whenText(scheduled.validFrom)}.`}</p>
      <Notice tone="danger">{notice}</Notice>
      <Field
        label="Motivo para anular el cambio programado"
        value={reason}
        maxLength={500}
        error={error}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button variant="secondary" disabled={sending} onClick={() => void cancel()}>
        Anular cambio programado
      </Button>
    </section>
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

/**
 * Reglas que el dueño todavía no decidió (docs/decisiones-pendientes.md): cada una nace con el valor
 * conservador y el ADMIN la cambia con motivo; el cambio queda en la auditoría.
 */
function RulesForm() {
  const [rules, setRules] = useState<RuleSetting[]>([]);
  const loadError = useLoad(fetchRules, setRules);
  return (
    <section aria-labelledby="reglas-titulo" className={styles.section}>
      <h2 id="reglas-titulo" className={styles.subtitle}>
        Reglas del negocio
      </h2>
      <p className={styles.help}>
        Mientras el dueño no decida, cada regla vale lo que ya hacía el sistema (la de devoluciones
        entre sucursales, lo más estricto). Cambiarla pide un motivo y queda registrado.
      </p>
      <Notice tone="danger">{loadError}</Notice>
      {rules.map((rule) => (
        <RuleForm key={rule.name} rule={rule} onSaved={setRules} />
      ))}
    </section>
  );
}

function RuleForm({
  rule,
  onSaved,
}: {
  rule: RuleSetting;
  onSaved: (rules: RuleSetting[]) => void;
}) {
  const [value, setValue] = useState(rule.value);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  async function save() {
    setNotice('');
    if (reason.trim() === '') {
      setError(REASON_ERROR);
      return;
    }
    setError('');
    setSending(true);
    try {
      onSaved(await setRule(rule.name, { value, reason: reason.trim() }));
      setReason('');
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo guardar.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label={rule.label}
      className={styles.section}
      submitLabel="Guardar regla"
      submitting={sending}
      onSubmit={() => void save()}
    >
      <Notice tone="danger">{notice}</Notice>
      <Select label={rule.label} value={value} onChange={(e) => setValue(e.target.value)}>
        {rule.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
            {option.value === rule.defaultValue ? ' (valor por defecto)' : ''}
          </option>
        ))}
      </Select>
      <Field
        label={`Motivo del cambio de «${rule.label}»`}
        value={reason}
        maxLength={500}
        error={error}
        onChange={(e) => setReason(e.target.value)}
      />
    </Form>
  );
}
