import { ConfirmDialog } from '../../design/ConfirmDialog';
import { REASON_MIN_LENGTH } from '@sisrep/shared';
import { IMPORT, RULES } from '../../copy/glossary';
import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../../api/counter';
import {
  acceptImportLocations,
  applyImport,
  type ApplyJob,
  fetchApplyJob,
  fetchImport,
  fetchImportIssues,
  fetchImports,
  fetchRevertJob,
  type ImportBatch,
  type ImportBatchDetail,
  type ImportIssuesPage,
  revertImport,
  type RevertJob,
  TEMPLATE_URL,
  uploadImport,
} from '../../api/imports';
import { formatBs } from '../../counter/format';
import { canRevertImport, canSeeCost } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { describeError } from '../product/describe-error';
import styles from './ImportScreen.module.css';

export function ImportScreen() {
  return <CounterLayout path="/importacion">{(me) => <Importer me={me} />}</CounterLayout>;
}

const ISSUES_PAGE = 50;
/** Cada cuánto se consulta un trabajo en curso (aplicar o revertir). */
export const APPLY_POLL_MS = 1000;
const count = new Intl.NumberFormat('es-BO');
const isActive = <J extends ApplyJob | RevertJob>(job: J | null): job is J =>
  job !== null && (job.status === 'QUEUED' || job.status === 'RUNNING');

/** Columnas de la plantilla, como las ve quien llenó el archivo. */
export const FIELD_LABELS = IMPORT.columns;

const STATUS_TEXT: Record<ImportBatch['status'], string> = {
  VALIDATED: 'Validado: listo para aplicar',
  WITH_ERRORS: 'Con errores: corrige el archivo y súbelo de nuevo',
  APPLIED: 'Aplicado',
  REVERTED: 'Revertido',
};

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-BO', { timeZone: 'America/La_Paz', hour12: false });

/**
 * Importación de productos (docs/plan-importador.md, IMP-28 a IMP-31): subir el archivo crea un
 * borrador validado en seco; con el reporte por fila a la vista, se aceptan las ubicaciones, marcas
 * y categorías nuevas y se aplica. Revertir un lote aplicado pide importacion.revertir.
 */
function Importer({ me }: { me: Me }) {
  const [batchId, setBatchId] = useState<string | null>(null);
  const [history, setHistory] = useState<ImportBatch[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const [revertedHere, setRevertedHere] = useState(false);

  useEffect(() => {
    let mounted = true;
    fetchImports().then(
      (list) => mounted && setHistory(list),
      (cause: unknown) => mounted && setHistoryError(describeError(cause, 'No se pudo cargar.')),
    );
    return () => {
      mounted = false;
    };
  }, [version]);

  return (
    <div className={styles.screen}>
      <Upload
        me={me}
        onUploaded={(id) => {
          setBatchId(id);
          refresh();
        }}
      />
      {batchId && (
        <BatchPanel
          key={batchId}
          batchId={batchId}
          version={version}
          showCost={canSeeCost(me.permissions)}
          onChanged={refresh}
        />
      )}
      <section aria-labelledby="historial" className={styles.section}>
        <h2 id="historial" className={styles.subtitle}>
          Lotes anteriores
        </h2>
        <Notice tone="danger">{historyError}</Notice>
        {history.length === 0 ? (
          <p>Todavía no hay lotes.</p>
        ) : (
          <table>
            <caption>Lotes de importación</caption>
            <thead>
              <tr>
                <th scope="col">Archivo</th>
                <th scope="col">Subido</th>
                <th scope="col">Filas</th>
                <th scope="col">Estado</th>
                <th scope="col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {history.map((b) => (
                <tr key={b.id}>
                  <td>{b.fileName}</td>
                  <td>{dateTime(b.createdAt)}</td>
                  <td>{b.rowCount}</td>
                  <td>{STATUS_TEXT[b.status]}</td>
                  <td>
                    <Button variant="secondary" onClick={() => setBatchId(b.id)}>
                      {`Ver ${b.fileName}`}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {/* Solo hay algo que revertir si algún lote está aplicado. Tras revertir el último, el
          formulario sigue un momento para que se lea el resultado. */}
      {canRevertImport(me.permissions) &&
        (revertedHere || history.some((b) => b.status === 'APPLIED')) && (
          <Revert
            batches={history.filter((b) => b.status === 'APPLIED')}
            onReverted={() => {
              setRevertedHere(true);
              refresh();
            }}
          />
        )}
    </div>
  );
}

function Upload({ me, onUploaded }: { me: Me; onUploaded: (id: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [branchId, setBranchId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  async function submit() {
    setNotice('');
    if (!file) {
      setError('Elige el archivo de la plantilla.');
      return;
    }
    setError('');
    setSending(true);
    try {
      const batch = await uploadImport(file, branchId || null);
      onUploaded(batch.id);
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo leer el archivo.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Subir archivo"
      className={styles.section}
      submitLabel="Validar archivo"
      submitting={sending}
      onSubmit={() => void submit()}
    >
      <h2 className={styles.subtitle}>Subir archivo</h2>
      <p className={styles.help}>
        Se valida sin cargar nada: después de revisar el reporte, se aplica. Hasta 20 MB y 50.000
        filas.{' '}
        <a href={TEMPLATE_URL} download="plantilla-productos.xlsx">
          Descargar la plantilla
        </a>
      </p>
      <Notice tone="danger">{notice}</Notice>
      <Field
        label="Archivo de la plantilla (.xlsx o .csv)"
        type="file"
        accept=".xlsx,.csv"
        error={error}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <Select
        label="Sucursal del stock inicial"
        value={branchId}
        onChange={(e) => setBranchId(e.target.value)}
      >
        <option value="">La central</option>
        {me.branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </Select>
    </Form>
  );
}

function BatchPanel({
  batchId,
  version,
  showCost,
  onChanged,
}: {
  batchId: string;
  /** Cambia cuando algo del historial cambió (aplicar, revertir): se vuelve a leer el lote. */
  version: number;
  showCost: boolean;
  onChanged: () => void;
}) {
  const [batch, setBatch] = useState<ImportBatchDetail | null>(null);
  const [notice, setNotice] = useState('');
  const [brands, setBrands] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [vehicles, setVehicles] = useState<string[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmingApply, setConfirmingApply] = useState(false);
  // Aplicación en segundo plano (MW-20): el último pedido del lote, si hay.
  const [job, setJob] = useState<ApplyJob | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchImport(batchId).then(
      (b) => mounted && setBatch(b),
      (cause: unknown) => mounted && setNotice(describeError(cause, 'No se pudo cargar el lote.')),
    );
    return () => {
      mounted = false;
    };
  }, [batchId, version]);

  // Al abrir el lote: si se está aplicando (o el último intento falló), se ve sin volver a pedirlo.
  // Un 404 es que nunca se pidió aplicarlo.
  useEffect(() => {
    let mounted = true;
    fetchApplyJob(batchId).then(
      (j) => mounted && setJob(j),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, [batchId]);

  // Mientras el trabajo está en curso se consulta cada APPLY_POLL_MS; al terminar, se vuelve a leer
  // el lote y el historial. Una consulta fallida se reintenta.
  useEffect(() => {
    if (!job || !isActive(job)) return;
    let mounted = true;
    const timer = setTimeout(() => {
      fetchApplyJob(batchId).then(
        (next) => {
          if (!mounted) return;
          setJob(next);
          if (!isActive(next)) onChanged();
        },
        () => mounted && setJob({ ...job }),
      );
    }, APPLY_POLL_MS);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [job, batchId, onChanged]);

  if (!batch) {
    return <Notice tone="danger">{notice}</Notice>;
  }
  const pendingLocations = batch.newLocations
    .map((l) => l.name)
    .filter((name) => !batch.acceptedLocations.includes(name));
  const pending = batch.status === 'VALIDATED';
  const toggle = (list: string[], set: (v: string[]) => void, name: string, on: boolean) =>
    set(on ? [...list, name] : list.filter((n) => n !== name));

  async function run(action: () => Promise<void>, failure: string) {
    setNotice('');
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setNotice(describeError(cause, failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={styles.section} aria-label={`Lote ${batch.fileName}`}>
      <h2 className={styles.subtitle}>{`Lote ${batch.fileName}`}</h2>
      <p role="status">{STATUS_TEXT[batch.status]}</p>
      <ul className={styles.facts}>
        <li>{`Filas: ${batch.rowCount}. Errores: ${batch.errorCount}. Advertencias: ${batch.warningCount}.`}</li>
        <li>{`Productos nuevos: ${batch.summary.newProducts}. Ya existentes (se omiten): ${batch.summary.existingProducts}.`}</li>
        <li>{`Unidades de stock inicial: ${batch.summary.units}.`}</li>
        {showCost && batch.summary.totalCost !== undefined && (
          <li>{`Total valorizado: ${formatBs(batch.summary.totalCost)}.`}</li>
        )}
        {batch.appliedSummary && (
          <li>{`Aplicado: ${batch.appliedSummary.createdProducts} productos, ${batch.appliedSummary.movements} movimientos de stock inicial.`}</li>
        )}
        {batch.revertReason && <li>{`Revertido: ${batch.revertReason}`}</li>}
      </ul>
      <Notice tone="danger">
        {notice || (job?.status === 'FAILED' ? job.error?.message : '')}
      </Notice>
      {isActive(job) && (
        <div className={styles.progress}>
          <p role="status">{`Aplicando el lote: ${count.format(job.processedRows)} de ${count.format(job.totalRows)} filas.`}</p>
          <progress
            aria-label="Progreso de la aplicación"
            max={Math.max(job.totalRows, 1)}
            value={job.processedRows}
          />
        </div>
      )}
      {job?.status === 'SUCCEEDED' && job.summary && (
        <p role="status">{`Lote aplicado: ${job.summary.createdProducts} productos y ${job.summary.movements} movimientos de stock inicial.`}</p>
      )}

      {pending && batch.newLocations.length > 0 && (
        <fieldset className={styles.choices}>
          <legend>Ubicaciones nuevas que se crearán</legend>
          {batch.newLocations.map((l) => (
            <label key={l.name} className={styles.check}>
              <input
                type="checkbox"
                disabled={batch.acceptedLocations.includes(l.name)}
                checked={batch.acceptedLocations.includes(l.name) || locations.includes(l.name)}
                onChange={(e) => toggle(locations, setLocations, l.name, e.target.checked)}
              />
              {`${l.name} (${l.rows} ${l.rows === 1 ? 'fila' : 'filas'})`}
            </label>
          ))}
          {pendingLocations.length > 0 && (
            <div className={styles.actions}>
              {/* Todas de una vez: lo mismo que marcar cada casilla y «Aceptar ubicaciones». */}
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const next = await acceptImportLocations(
                      batch.id,
                      batch.newLocations.map((l) => l.name),
                    );
                    setBatch(next);
                    setLocations([]);
                  }, 'No se pudieron aceptar las ubicaciones.')
                }
              >
                {IMPORT.acceptAllLocations}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const next = await acceptImportLocations(batch.id, [
                      ...batch.acceptedLocations,
                      ...locations,
                    ]);
                    setBatch(next);
                    setLocations([]);
                  }, 'No se pudieron aceptar las ubicaciones.')
                }
              >
                Aceptar ubicaciones
              </Button>
            </div>
          )}
        </fieldset>
      )}
      {pending && batch.newBrands.length > 0 && (
        <Choices
          legend="Marcas nuevas que se crearán"
          items={batch.newBrands}
          chosen={brands}
          onToggle={(name, on) => toggle(brands, setBrands, name, on)}
          onAll={() => setBrands(batch.newBrands.map((i) => i.name))}
        />
      )}
      {pending && batch.newCategories.length > 0 && (
        <Choices
          legend="Categorías nuevas que se crearán"
          items={batch.newCategories}
          chosen={categories}
          onToggle={(name, on) => toggle(categories, setCategories, name, on)}
          onAll={() => setCategories(batch.newCategories.map((i) => i.name))}
        />
      )}
      {pending && batch.newVehicles.length > 0 && (
        <Choices
          legend="Vehículos nuevos que se crearán"
          items={batch.newVehicles}
          chosen={vehicles}
          onToggle={(name, on) => toggle(vehicles, setVehicles, name, on)}
          onAll={() => setVehicles(batch.newVehicles.map((i) => i.name))}
        />
      )}
      {pending && (
        <div className={styles.actions}>
          {pendingLocations.length > 0 && (
            <p className={styles.help}>Acepta las ubicaciones nuevas antes de aplicar.</p>
          )}
          <Button
            disabled={busy || isActive(job) || pendingLocations.length > 0}
            onClick={() => setConfirmingApply(true)}
          >
            Aplicar lote
          </Button>
        </div>
      )}
      {/* Aplicar crea productos y stock: se confirma como «Revertir» (auditoría de flujos admin). */}
      <ConfirmDialog
        open={confirmingApply}
        title={IMPORT.applyConfirmTitle}
        confirmLabel={IMPORT.applyConfirmLabel}
        sending={busy}
        onConfirm={() => {
          setConfirmingApply(false);
          void run(async () => {
            setJob(
              await applyImport(batch.id, {
                acceptBrands: brands,
                acceptCategories: categories,
                acceptVehicles: vehicles,
              }),
            );
          }, 'No se pudo aplicar el lote.');
        }}
        onCancel={() => setConfirmingApply(false)}
      >
        <p>{IMPORT.applyConfirmBody(batch.summary.newProducts, batch.summary.units)}</p>
      </ConfirmDialog>
      <Issues batchId={batch.id} />
    </article>
  );
}

function Choices({
  legend,
  items,
  chosen,
  onToggle,
  onAll,
}: {
  legend: string;
  items: { name: string; rows: number }[];
  chosen: string[];
  onToggle: (name: string, on: boolean) => void;
  onAll: () => void;
}) {
  const all = items.every((item) => chosen.includes(item.name));
  return (
    <fieldset className={styles.choices}>
      <legend>{legend}</legend>
      {items.map((item) => (
        <label key={item.name} className={styles.check}>
          <input
            type="checkbox"
            checked={chosen.includes(item.name)}
            onChange={(e) => onToggle(item.name, e.target.checked)}
          />
          {`${item.name} (${item.rows} ${item.rows === 1 ? 'fila' : 'filas'})`}
        </label>
      ))}
      {items.length > 1 && !all && (
        <div>
          <Button variant="secondary" onClick={onAll} aria-label={`${IMPORT.checkAll}: ${legend}`}>
            {IMPORT.checkAll}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function Issues({ batchId }: { batchId: string }) {
  const [severity, setSeverity] = useState<'ERROR' | 'WARNING' | ''>('');
  const [from, setFrom] = useState(0);
  const [page, setPage] = useState<ImportIssuesPage | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let mounted = true;
    fetchImportIssues(batchId, { severity: severity || null, from, limit: ISSUES_PAGE }).then(
      (p) => mounted && setPage(p),
      (cause: unknown) =>
        mounted && setNotice(describeError(cause, 'No se pudieron cargar las incidencias.')),
    );
    return () => {
      mounted = false;
    };
  }, [batchId, severity, from]);

  return (
    <section aria-labelledby="incidencias" className={styles.block}>
      <h3 id="incidencias" className={styles.blockTitle}>
        Reporte por fila
      </h3>
      <Select
        label="Mostrar"
        value={severity}
        onChange={(e) => {
          setSeverity(e.target.value as typeof severity);
          setFrom(0);
        }}
      >
        <option value="">Errores y advertencias</option>
        <option value="ERROR">Solo errores</option>
        <option value="WARNING">Solo advertencias</option>
      </Select>
      <Notice tone="danger">{notice}</Notice>
      {page && page.total === 0 && <p>Sin incidencias.</p>}
      {page && page.total > 0 && (
        <>
          <table>
            <caption>Incidencias por fila</caption>
            <thead>
              <tr>
                <th scope="col">Fila</th>
                <th scope="col">Columna</th>
                <th scope="col">Tipo</th>
                <th scope="col">Qué pasa</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((issue, i) => (
                <tr key={`${issue.rowNumber}-${issue.code}-${i}`} data-severity={issue.severity}>
                  <td>{issue.rowNumber}</td>
                  <td>{issue.field ? (FIELD_LABELS[issue.field] ?? issue.field) : '—'}</td>
                  <td>{issue.severity === 'ERROR' ? 'Error' : 'Advertencia'}</td>
                  <td>{issue.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>{`Mostrando ${from + 1} a ${from + page.items.length} de ${page.total}.`}</p>
          <div className={styles.actions}>
            <Button
              variant="secondary"
              disabled={from === 0}
              onClick={() => setFrom(Math.max(0, from - ISSUES_PAGE))}
            >
              Anteriores
            </Button>
            <Button
              variant="secondary"
              disabled={from + page.items.length >= page.total}
              onClick={() => setFrom(from + ISSUES_PAGE)}
            >
              Siguientes
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function Revert({ batches, onReverted }: { batches: ImportBatch[]; onReverted: () => void }) {
  const [batchId, setBatchId] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ batch?: string; reason?: string }>({});
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState(false);
  // La reversión corre en segundo plano (MW-21): el trabajo pedido y su progreso.
  const [running, setRunning] = useState<RevertJob | null>(null);

  useEffect(() => {
    if (!running || !isActive(running)) return;
    let mounted = true;
    const timer = setTimeout(() => {
      fetchRevertJob(running.batchId).then(
        (next) => {
          if (!mounted) return;
          setRunning(next);
          if (next.status === 'SUCCEEDED' && next.summary) {
            setDone(
              `Lote revertido: ${next.summary.cancelledMovements} movimientos anulados y ${next.summary.discontinuedProducts} productos discontinuados.`,
            );
            setBatchId('');
            setReason('');
          }
          if (next.status === 'FAILED')
            setNotice(next.error?.message ?? 'No se pudo revertir el lote.');
          if (next.status === 'SUCCEEDED' || next.status === 'FAILED') onReverted();
        },
        () => mounted && setRunning({ ...running }),
      );
    }, APPLY_POLL_MS);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [running, onReverted]);

  function submit() {
    setNotice('');
    setDone('');
    const found = {
      ...(batchId === '' && { batch: 'Elige el lote que se revierte.' }),
      ...(reason.trim().length < REASON_MIN_LENGTH && {
        reason: RULES.reasonTooShort('de la reversión'),
      }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setAsking(true);
  }

  async function revert() {
    setAsking(false);
    setSending(true);
    try {
      setRunning(await revertImport(batchId, reason.trim()));
    } catch (cause) {
      setNotice(describeError(cause, 'No se pudo revertir el lote.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Form
      aria-label="Revertir un lote"
      className={styles.section}
      submitLabel="Revertir lote"
      submitting={sending || isActive(running)}
      onSubmit={submit}
    >
      <h2 className={styles.subtitle}>Revertir un lote aplicado</h2>
      <ConfirmDialog
        open={asking}
        title="¿Revertir el lote?"
        confirmLabel="Sí, revertir"
        onConfirm={() => void revert()}
        onCancel={() => setAsking(false)}
      >
        <p>Revertir anula el stock inicial del lote y discontinúa sus productos.</p>
      </ConfirmDialog>
      <p className={styles.help}>
        No borra nada: anula el stock inicial con movimientos inversos en el historial de
        movimientos y deja los productos discontinuados. Si un producto ya se vendió o se movió, no
        se puede revertir.
      </p>
      <Notice tone="danger">{notice}</Notice>
      {done && <p role="status">{done}</p>}
      {isActive(running) && (
        <div className={styles.progress}>
          <p role="status">{`Revirtiendo el lote: ${count.format(running.processedRows)} de ${count.format(running.totalRows)} movimientos.`}</p>
          <progress
            aria-label="Progreso de la reversión"
            max={Math.max(running.totalRows, 1)}
            value={running.processedRows}
          />
        </div>
      )}
      <Select
        label="Lote que se revierte"
        value={batchId}
        error={errors.batch}
        onChange={(e) => setBatchId(e.target.value)}
      >
        <option value="">Elige un lote aplicado</option>
        {batches.map((b) => (
          <option key={b.id} value={b.id}>
            {`${b.fileName} (${dateTime(b.createdAt)})`}
          </option>
        ))}
      </Select>
      <Field
        label="Motivo de la reversión"
        value={reason}
        maxLength={500}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </Form>
  );
}
