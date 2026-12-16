import { useCallback, useEffect, useState } from 'react';
import {
  type AuditEvent,
  type AuditFilters,
  type AuditOptions,
  fetchAudit,
  fetchAuditOptions,
} from '../../api/audit';
import { AUDIT } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Dialog } from '../../design/Dialog';
import { EmptyState } from '../../design/EmptyState';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { formatWhen } from '../transfer/transfer-rules';
import { detailLines, rangeProblem } from './audit-rules';
import styles from './AuditScreen.module.css';

export function AuditScreen() {
  return <CounterLayout path="/auditoria">{() => <Audit />}</CounterLayout>;
}

function Audit() {
  const [options, setOptions] = useState<AuditOptions | null>(null);
  const [draft, setDraft] = useState<AuditFilters>({});
  const [applied, setApplied] = useState<AuditFilters>({});
  const [rows, setRows] = useState<AuditEvent[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<AuditEvent | null>(null);

  const first = useCallback(async (filters: AuditFilters) => {
    try {
      const page = await fetchAudit(filters);
      setRows(page.items);
      setCursor(page.nextCursor);
      setNotice('');
    } catch {
      setNotice(AUDIT.loadFailed);
    }
  }, []);

  useEffect(() => {
    void fetchAuditOptions()
      .then(setOptions)
      .catch(() => setNotice(AUDIT.loadFailed));
  }, []);
  useEffect(() => {
    void first(applied);
  }, [applied, first]);

  async function more() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await fetchAudit(applied, cursor);
      setRows((current) => [...(current ?? []), ...page.items]);
      setCursor(page.nextCursor);
    } catch {
      setNotice(AUDIT.loadFailed);
    } finally {
      setLoadingMore(false);
    }
  }

  const problem = rangeProblem(draft.from ?? '', draft.to ?? '');
  const set = (patch: Partial<AuditFilters>) => setDraft((d) => ({ ...d, ...patch }));
  const who = (e: AuditEvent) => e.actor?.fullName ?? AUDIT.system;

  return (
    <div className={styles.screen}>
      <p className={styles.muted}>{AUDIT.help}</p>
      <form
        className={styles.filters}
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem) setApplied(draft);
        }}
      >
        <Select
          label={AUDIT.filters.actor}
          value={draft.actorId ?? ''}
          onChange={(e) => set({ actorId: e.target.value })}
        >
          <option value="">{AUDIT.filters.anyActor}</option>
          {options?.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName} ({u.username})
            </option>
          ))}
        </Select>
        <Select
          label={AUDIT.filters.action}
          value={draft.action ?? ''}
          onChange={(e) => set({ action: e.target.value })}
        >
          <option value="">{AUDIT.filters.anyAction}</option>
          {options?.actions.map((a) => (
            <option key={a.action} value={a.action}>
              {a.action}
            </option>
          ))}
        </Select>
        <Select
          label={AUDIT.filters.entity}
          value={draft.entityType ?? ''}
          onChange={(e) => set({ entityType: e.target.value })}
        >
          <option value="">{AUDIT.filters.anyEntity}</option>
          {options?.entityTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        <Field
          label={AUDIT.filters.entityId}
          value={draft.entityId ?? ''}
          onChange={(e) => set({ entityId: e.target.value })}
        />
        <Field
          label={AUDIT.filters.from}
          type="date"
          value={draft.from ?? ''}
          onChange={(e) => set({ from: e.target.value })}
        />
        <Field
          label={AUDIT.filters.to}
          type="date"
          value={draft.to ?? ''}
          onChange={(e) => set({ to: e.target.value })}
          error={problem ?? undefined}
        />
        <div className={styles.actions}>
          <Button type="submit" disabled={problem !== null}>
            {AUDIT.filters.apply}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setDraft({});
              setApplied({});
            }}
          >
            {AUDIT.filters.clear}
          </Button>
        </div>
      </form>
      <Notice tone="danger">{notice}</Notice>
      {rows !== null && rows.length === 0 && (
        <EmptyState title={AUDIT.empty.title} hint={AUDIT.empty.hint} />
      )}
      {rows !== null && rows.length > 0 && (
        <>
          <table>
            <caption>{AUDIT.table}</caption>
            <thead>
              <tr>
                <th scope="col">{AUDIT.columns.when}</th>
                <th scope="col">{AUDIT.columns.who}</th>
                <th scope="col">{AUDIT.columns.action}</th>
                <th scope="col">{AUDIT.columns.entity}</th>
                <th scope="col">{AUDIT.columns.detail}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>{formatWhen(e.occurredAt)}</td>
                  <td>{who(e)}</td>
                  <td>
                    {e.action}
                    {e.category === 'security' && (
                      <span className={styles.muted}> · {AUDIT.security}</span>
                    )}
                  </td>
                  <td>
                    {e.entityType} <span className={styles.muted}>{e.entityId}</span>
                  </td>
                  <td>
                    <Button
                      variant="secondary"
                      aria-label={AUDIT.detailButton(e.action)}
                      onClick={() => setOpen(e)}
                    >
                      Ver
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cursor ? (
            <div className={styles.actions}>
              <Button variant="secondary" loading={loadingMore} onClick={() => void more()}>
                {AUDIT.more}
              </Button>
            </div>
          ) : (
            <p className={styles.muted}>{AUDIT.end}</p>
          )}
        </>
      )}
      <Dialog
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open ? AUDIT.detailTitle(open.action) : ''}
      >
        {open && <Detail event={open} />}
        <Button onClick={() => setOpen(null)}>{AUDIT.close}</Button>
      </Dialog>
    </div>
  );
}

function Detail({ event }: { event: AuditEvent }) {
  const before = detailLines(event.before);
  const after = detailLines(event.after);
  return (
    <div className={styles.block}>
      <p>
        {formatWhen(event.occurredAt)} · {event.actor?.fullName ?? AUDIT.system}
      </p>
      {event.approver && (
        <p>
          {AUDIT.approver}: {event.approver.fullName}
        </p>
      )}
      {event.reason && (
        <p>
          {AUDIT.reason}: {event.reason}
        </p>
      )}
      <Lines title={AUDIT.before} lines={before} />
      <Lines title={AUDIT.after} lines={after} />
      {before.length === 0 && after.length === 0 && (
        <p className={styles.muted}>{AUDIT.noDetail}</p>
      )}
      {event.requestId && (
        <p className={styles.muted}>
          {AUDIT.requestId}: {event.requestId}
        </p>
      )}
    </div>
  );
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <ul className={styles.lines}>
        {lines.map((line, i) => (
          <li key={`${i}-${line}`}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
