import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/errors';
import { storeUsersApi, type UserOptions, type UserRow, type UsersApi } from '../../api/users';
import { USERS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { Dialog } from '../../design/Dialog';
import { EmptyState } from '../../design/EmptyState';
import { Field } from '../../design/Field';
import { MissingList } from '../../design/MissingList';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { useStepUp } from '../../session/step-up';
import { CounterLayout } from '../counter/CounterLayout';
import { formatWhen } from '../transfer/transfer-rules';
import { createMissing, reasonProblem } from './users-rules';
import styles from './UsersScreen.module.css';

export function UsersScreen() {
  return <CounterLayout path="/usuarios">{() => <Users api={storeUsersApi} />}</CounterLayout>;
}

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

type Secret = { user: string; password: string; expiresAt: string };
type Modal =
  | { kind: 'deactivate'; user: UserRow }
  | { kind: 'unassign'; user: UserRow; assignmentId: string; roleName: string }
  | { kind: 'reactivate'; user: UserRow }
  | { kind: 'password'; user: UserRow }
  | { kind: 'mfa'; user: UserRow }
  | null;

export function Users({ api }: { api: UsersApi }) {
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [options, setOptions] = useState<UserOptions | null>(null);
  const [notice, setNotice] = useState('');
  const [success, setSuccess] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const stepUp = useStepUp();

  const load = useCallback(async () => {
    try {
      const [users, opts] = await Promise.all([api.fetchUsers(), api.fetchUserOptions()]);
      setRows(users.items);
      setOptions(opts);
      setNotice('');
    } catch {
      setNotice(USERS.loadFailed);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  function replace(updated: UserRow) {
    setRows((current) => current?.map((r) => (r.id === updated.id ? updated : r)) ?? current);
  }

  const current = rows?.find((r) => r.id === selected) ?? null;

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <Button onClick={() => setCreating(true)}>{USERS.newButton}</Button>
      </div>
      <Notice tone="danger">{notice}</Notice>
      <Notice tone="success">{success}</Notice>
      {rows !== null && rows.length === 0 && (
        <EmptyState title={USERS.empty.title} hint={USERS.empty.hint} />
      )}
      {rows !== null && rows.length > 0 && (
        <table>
          <caption>{USERS.table}</caption>
          <thead>
            <tr>
              <th scope="col">{USERS.columns.user}</th>
              <th scope="col">{USERS.columns.name}</th>
              <th scope="col">{USERS.columns.status}</th>
              <th scope="col">{USERS.columns.roles}</th>
              <th scope="col">{USERS.columns.actions}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.username} {r.isSelf && <span className={styles.muted}>{USERS.you}</span>}
                </td>
                <td>{r.fullName}</td>
                <td>{USERS.status[r.status]}</td>
                <td>
                  {r.assignments.length === 0
                    ? USERS.noRoles
                    : r.assignments.map((a) => USERS.roleAt(a.roleName, a.branchName)).join(', ')}
                </td>
                <td>
                  <Button
                    variant="secondary"
                    aria-label={USERS.manage(r.fullName)}
                    onClick={() => setSelected(r.id)}
                  >
                    {USERS.manageButton}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {current && options && (
        <section className={styles.panel} aria-label={USERS.manage(current.fullName)}>
          <h2 className={styles.heading}>{USERS.manage(current.fullName)}</h2>
          <ul className={styles.roles}>
            {current.assignments.map((a) => (
              <li key={a.id} className={styles.role}>
                <span>{USERS.roleAt(a.roleName, a.branchName)}</span>
                {(!a.isAdminRole || api.platform) && (
                  <Button
                    variant="secondary"
                    aria-label={USERS.removeRole(a.roleName)}
                    onClick={() => {
                      setNotice('');
                      setModal({
                        kind: 'unassign',
                        user: current,
                        assignmentId: a.id,
                        roleName: a.roleName,
                      });
                    }}
                  >
                    {USERS.removeRole(a.roleName)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <AssignForm
            options={options}
            onAssign={(body) =>
              stepUp
                .run(() => api.assignRole(current.id, body))
                .then((u) => {
                  replace(u);
                  setNotice('');
                })
                .catch((e: unknown) => setNotice(message(e, USERS.assignFailed)))
            }
          />
          <div className={styles.actions}>
            {current.can.deactivate && (
              <Button
                variant="secondary"
                onClick={() => setModal({ kind: 'deactivate', user: current })}
              >
                {USERS.deactivate}
              </Button>
            )}
            {current.can.reactivate && (
              <Button
                variant="secondary"
                onClick={() => setModal({ kind: 'reactivate', user: current })}
              >
                {USERS.reactivate}
              </Button>
            )}
            {current.can.resetPassword && (
              <Button
                variant="secondary"
                onClick={() => setModal({ kind: 'password', user: current })}
              >
                {USERS.resetPassword}
              </Button>
            )}
            {current.can.resetMfa && (
              <Button variant="secondary" onClick={() => setModal({ kind: 'mfa', user: current })}>
                {USERS.resetMfa}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setSelected(null)}>
              {USERS.close}
            </Button>
          </div>
          {current.isSelf && <p className={styles.muted}>{USERS.cannotSelf}</p>}
        </section>
      )}

      {options && (
        <CreateDialog
          open={creating}
          options={options}
          platform={api.platform}
          onClose={() => setCreating(false)}
          onCreate={(body) =>
            stepUp
              .run(() => api.createUser(body))
              .then((r) => {
                setCreating(false);
                setSecret({
                  user: r.user.username,
                  password: r.temporaryPassword,
                  expiresAt: r.expiresAt,
                });
                setRows((c) => (c ? [...c, r.user] : [r.user]));
              })
          }
        />
      )}

      <RemoveRoleDialog
        modal={modal}
        onClose={() => setModal(null)}
        onRemove={(m, reason) =>
          stepUp
            .run(() => api.unassignRole(m.user.id, m.assignmentId, reason))
            .then((u) => {
              replace(u);
              setModal(null);
            })
        }
      />
      <DeactivateDialog
        modal={modal}
        onClose={() => setModal(null)}
        onDeactivate={(u, reason) =>
          stepUp
            .run(() => api.deactivateUser(u.id, reason))
            .then((r) => {
              replace(r);
              setModal(null);
            })
        }
      />
      <PasswordDialog
        platform={api.platform}
        modal={modal}
        onClose={() => setModal(null)}
        onReset={(u, actorPassword) =>
          stepUp
            .run(() => api.resetPassword(u.id, actorPassword))
            .then((r) => {
              setModal(null);
              setSecret({
                user: u.username,
                password: r.temporaryPassword,
                expiresAt: r.expiresAt,
              });
              void load();
            })
        }
      />
      <ConfirmDialog
        open={modal?.kind === 'reactivate'}
        title={modal?.kind === 'reactivate' ? USERS.reactivateTitle(modal.user.fullName) : ''}
        confirmLabel={USERS.reactivateConfirm}
        onCancel={() => setModal(null)}
        onConfirm={() => {
          if (modal?.kind !== 'reactivate') return;
          const u = modal.user;
          stepUp
            .run(() => api.reactivateUser(u.id))
            .then((r) => {
              replace(r.user);
              setModal(null);
              setSecret({
                user: u.username,
                password: r.temporaryPassword,
                expiresAt: r.expiresAt,
              });
            })
            .catch((e: unknown) => {
              setModal(null);
              setNotice(message(e, USERS.reactivateFailed));
            });
        }}
      >
        <p>{USERS.reactivateBody}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={modal?.kind === 'mfa'}
        title={modal?.kind === 'mfa' ? USERS.resetMfaTitle(modal.user.fullName) : ''}
        confirmLabel={USERS.resetMfaConfirm}
        onCancel={() => setModal(null)}
        onConfirm={() => {
          if (modal?.kind !== 'mfa') return;
          const u = modal.user;
          stepUp
            .run(() => api.resetMfa(u.id))
            .then(() => {
              setModal(null);
              setSuccess(USERS.resetMfaDone);
              void load();
            })
            .catch((e: unknown) => {
              setModal(null);
              setNotice(message(e, USERS.resetMfaFailed));
            });
        }}
      >
        <p>{USERS.resetMfaBody}</p>
      </ConfirmDialog>

      <Dialog
        open={secret !== null}
        onClose={() => setSecret(null)}
        title={secret ? USERS.temporaryFor(secret.user) : USERS.temporaryTitle}
      >
        <p>{USERS.temporaryWarning}</p>
        <p className={styles.secret} data-testid="temporary-password">
          {secret?.password}
        </p>
        {secret && (
          <p className={styles.muted}>{USERS.temporaryExpires(formatWhen(secret.expiresAt))}</p>
        )}
        <Button onClick={() => setSecret(null)}>{USERS.temporaryDone}</Button>
      </Dialog>
      {stepUp.dialog}
    </div>
  );
}

function AssignForm({
  options,
  onAssign,
}: {
  options: UserOptions;
  onAssign: (body: { roleId: string; branchId?: string; reason: string }) => Promise<void>;
}) {
  const [roleId, setRoleId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [reason, setReason] = useState('');
  const role = options.roles.find((r) => r.id === roleId);
  const needsBranch = role?.scope === 'BRANCH';
  const ready =
    role !== undefined && (!needsBranch || branchId !== '') && reasonProblem(reason) === null;
  return (
    <div className={styles.panel}>
      <h3>{USERS.assignTitle}</h3>
      <Select label={USERS.role} value={roleId} onChange={(e) => setRoleId(e.target.value)}>
        <option value="">{USERS.pickRole}</option>
        {options.roles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </Select>
      {needsBranch && (
        <Select label={USERS.branch} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">{USERS.pickBranch}</option>
          {options.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      )}
      <Field
        label={USERS.assignReason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className={styles.actions}>
        <Button
          disabled={!ready}
          onClick={() =>
            void onAssign({
              roleId,
              ...(needsBranch ? { branchId } : {}),
              reason: reason.trim(),
            }).then(() => {
              setRoleId('');
              setBranchId('');
              setReason('');
            })
          }
        >
          {USERS.assignButton}
        </Button>
      </div>
    </div>
  );
}

function CreateDialog(props: {
  open: boolean;
  platform: boolean;
  options: UserOptions;
  onClose: () => void;
  onCreate: (body: {
    username: string;
    fullName: string;
    roleId: string;
    branchId?: string;
  }) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [roleId, setRoleId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const role = props.options.roles.find((r) => r.id === roleId);
  const missing = createMissing({ username, fullName, role, branchId });

  async function submit() {
    if (missing.length > 0) return;
    setSending(true);
    setNotice('');
    try {
      await props.onCreate({
        username: username.trim(),
        fullName: fullName.trim(),
        roleId,
        ...(role?.scope === 'BRANCH' ? { branchId } : {}),
      });
      setUsername('');
      setFullName('');
      setRoleId('');
      setBranchId('');
    } catch (e) {
      setNotice(message(e, USERS.createFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={props.open} onClose={props.onClose} title={USERS.createTitle}>
      <Field
        label={USERS.username}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoComplete="off"
      />
      <Field
        label={USERS.fullName}
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        autoComplete="off"
      />
      <Select label={USERS.role} value={roleId} onChange={(e) => setRoleId(e.target.value)}>
        <option value="">{USERS.pickRole}</option>
        {props.options.roles
          .filter((r) => props.platform || !r.isAdminRole)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
      </Select>
      {role?.scope === 'BRANCH' && (
        <Select label={USERS.branch} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">{USERS.pickBranch}</option>
          {props.options.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      )}
      {!props.platform && <p className={styles.muted}>{USERS.adminByConsole}</p>}
      <MissingList intro={USERS.createMissing} items={missing} />
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} disabled={missing.length > 0} onClick={() => void submit()}>
          {USERS.createButton}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}

function DeactivateDialog(props: {
  modal: Modal;
  onClose: () => void;
  onDeactivate: (user: UserRow, reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const user = props.modal?.kind === 'deactivate' ? props.modal.user : null;
  async function submit() {
    if (!user) return;
    const problem = reasonProblem(reason);
    if (problem) {
      setNotice(USERS.deactivateNeedsReason);
      return;
    }
    setSending(true);
    try {
      await props.onDeactivate(user, reason.trim());
      setReason('');
      setNotice('');
    } catch (e) {
      setNotice(message(e, USERS.deactivateFailed));
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog
      open={user !== null}
      onClose={props.onClose}
      title={user ? USERS.deactivateTitle(user.fullName) : ''}
    >
      <p>{USERS.deactivateHelp}</p>
      <Field
        label={USERS.deactivateReason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} onClick={() => void submit()}>
          {USERS.deactivate}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}

type UnassignModal = Extract<NonNullable<Modal>, { kind: 'unassign' }>;

function RemoveRoleDialog(props: {
  modal: Modal;
  onClose: () => void;
  onRemove: (modal: UnassignModal, reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const target = props.modal?.kind === 'unassign' ? props.modal : null;
  async function submit() {
    if (!target) return;
    if (reasonProblem(reason)) {
      setNotice(USERS.assignNeedsReason);
      return;
    }
    setSending(true);
    try {
      await props.onRemove(target, reason.trim());
      setReason('');
      setNotice('');
    } catch (e) {
      setNotice(message(e, USERS.removeRoleFailed));
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog
      open={target !== null}
      onClose={props.onClose}
      title={target ? USERS.removeRoleTitle(target.roleName, target.user.fullName) : ''}
    >
      <p>{USERS.removeRoleHelp}</p>
      <Field
        label={USERS.removeRoleReason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} onClick={() => void submit()}>
          {USERS.removeRoleConfirm}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}

function PasswordDialog(props: {
  platform: boolean;
  modal: Modal;
  onClose: () => void;
  onReset: (user: UserRow, actorPassword: string) => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const user = props.modal?.kind === 'password' ? props.modal.user : null;
  async function submit() {
    if (!user) return;
    if (!props.platform && password === '') {
      setNotice(USERS.resetPasswordNeeds);
      return;
    }
    setSending(true);
    try {
      await props.onReset(user, password);
      setPassword('');
      setNotice('');
    } catch (e) {
      setNotice(message(e, USERS.resetPasswordFailed));
    } finally {
      setSending(false);
    }
  }
  return (
    <Dialog
      open={user !== null}
      onClose={props.onClose}
      title={user ? USERS.resetPasswordTitle(user.fullName) : ''}
    >
      <p>{props.platform ? USERS.resetPasswordHelpPlatform : USERS.resetPasswordHelp}</p>
      {!props.platform && (
        <Field
          label={USERS.actorPassword}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      )}
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} onClick={() => void submit()}>
          {USERS.resetPasswordConfirm}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}
