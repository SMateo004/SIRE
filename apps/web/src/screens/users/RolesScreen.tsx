import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/errors';
import { fetchRoles, type Matrix, type RoleRow, saveRolePermissions } from '../../api/users';
import { ROLES } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { useStepUp } from '../../session/step-up';
import { CounterLayout } from '../counter/CounterLayout';
import { reasonProblem } from './users-rules';
import { diffPermissions } from './roles-rules';
import styles from './RolesScreen.module.css';

export function RolesScreen() {
  return <CounterLayout path="/roles">{() => <Roles />}</CounterLayout>;
}

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

function Roles() {
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [editing, setEditing] = useState<RoleRow | null>(null);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [success, setSuccess] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const stepUp = useStepUp();

  const load = useCallback(async () => {
    try {
      setMatrix(await fetchRoles());
      setNotice('');
    } catch {
      setNotice(ROLES.loadFailed);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  function startEdit(role: RoleRow) {
    setEditing(role);
    setDraft(new Set(role.permissions));
    setReason('');
    setNotice('');
    setSuccess('');
  }

  function toggle(key: string) {
    setDraft((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const diff = editing ? diffPermissions(editing.permissions, [...draft]) : null;
  const changed = diff !== null && (diff.added.length > 0 || diff.removed.length > 0);

  async function save() {
    if (!editing) return;
    setSending(true);
    try {
      const next = await stepUp.run(() =>
        saveRolePermissions(editing.id, [...draft].sort(), reason.trim()),
      );
      setMatrix(next);
      setEditing(null);
      setSuccess(ROLES.saved);
      setNotice('');
    } catch (e) {
      setNotice(message(e, ROLES.saveFailed));
    } finally {
      setSending(false);
      setConfirming(false);
    }
  }

  const modules = matrix ? [...new Set(matrix.permissions.map((p) => p.module))] : [];

  return (
    <div className={styles.screen}>
      <p className={styles.muted}>{ROLES.help}</p>
      <Notice tone="danger">{notice}</Notice>
      <Notice tone="success">{success}</Notice>
      {matrix && (
        <div className={styles.scroll}>
          <table>
            <caption>{ROLES.matrix}</caption>
            <thead>
              <tr>
                <th scope="col">{ROLES.permission}</th>
                {matrix.roles.map((r) => (
                  <th key={r.id} scope="col">
                    {r.name}
                    <span className={styles.note}>{ROLES.users(r.userCount)}</span>
                    {r.locked && <span className={styles.note}>{ROLES.locked}</span>}
                    {r.provisional && <span className={styles.note}>{ROLES.provisional}</span>}
                    {!r.locked && (
                      <>
                        <Button
                          variant="secondary"
                          aria-label={ROLES.edit(r.name)}
                          onClick={() => startEdit(r)}
                        >
                          Editar
                        </Button>
                      </>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modules.map((module) => (
                <ModuleRows
                  key={module}
                  module={module}
                  matrix={matrix}
                  editing={editing}
                  draft={draft}
                  onToggle={toggle}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && diff && (
        <section className={styles.panel} aria-label={ROLES.edit(editing.name)}>
          <h2 className={styles.heading}>{ROLES.edit(editing.name)}</h2>
          {editing.scope === 'BRANCH' && <p className={styles.muted}>{ROLES.branchOnly}</p>}
          <p>{changed ? ROLES.changes(diff.added.length, diff.removed.length) : ROLES.noChanges}</p>
          <Field label={ROLES.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
          {changed && reasonProblem(reason) && reason !== '' && (
            <Notice>{ROLES.needsReason}</Notice>
          )}
          <div className={styles.actions}>
            <Button
              disabled={!changed || reasonProblem(reason) !== null}
              onClick={() => setConfirming(true)}
            >
              {ROLES.save}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {ROLES.discard}
            </Button>
          </div>
        </section>
      )}
      <ConfirmDialog
        open={confirming && editing !== null && diff !== null}
        title={editing ? ROLES.confirmTitle(editing.name) : ''}
        confirmLabel={ROLES.confirmLabel}
        sending={sending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void save()}
      >
        {editing && diff && (
          <p>
            {ROLES.confirmBody(
              ROLES.users(editing.userCount),
              diff.added.length,
              diff.removed.length,
            )}
          </p>
        )}
      </ConfirmDialog>
      {stepUp.dialog}
    </div>
  );
}

function ModuleRows(props: {
  module: string;
  matrix: Matrix;
  editing: RoleRow | null;
  draft: Set<string>;
  onToggle: (key: string) => void;
}) {
  const perms = props.matrix.permissions.filter((p) => p.module === props.module);
  return (
    <>
      <tr>
        <th scope="colgroup" colSpan={props.matrix.roles.length + 1} className={styles.module}>
          {props.module}
        </th>
      </tr>
      {perms.map((p) => (
        <tr key={p.key}>
          <th scope="row" title={p.description}>
            {p.key}
            <br />
            <span className={styles.muted}>
              {p.scope === 'ORGANIZATION' ? ROLES.orgPermission : ROLES.branchPermission}
            </span>
          </th>
          {props.matrix.roles.map((r) => {
            const isEditing = props.editing?.id === r.id;
            const has = isEditing ? props.draft.has(p.key) : r.permissions.includes(p.key);
            const blocked = r.scope === 'BRANCH' && p.scope === 'ORGANIZATION';
            return (
              <td key={r.id} className={styles.cell}>
                {isEditing && !blocked ? (
                  <input
                    type="checkbox"
                    checked={has}
                    aria-label={ROLES.has(r.name, p.key)}
                    onChange={() => props.onToggle(p.key)}
                  />
                ) : has ? (
                  <span aria-label={ROLES.has(r.name, p.key)}>✓</span>
                ) : (
                  <span className={styles.muted} aria-hidden="true">
                    –
                  </span>
                )}
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
