import type { BranchView, StoreView } from '@sisrep/shared';
import { Link, useParams } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createBranch,
  enterSupport,
  fetchBranches,
  fetchStores,
  setBranchActive,
  setStoreStatus,
  updateBranch,
  updateStore,
} from '../../api/platform';
import { platformUsersApi } from '../../api/users';
import { PLATFORM, USERS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Notice } from '../../design/Notice';
import { setSupportToken } from '../../session/access-token';
import { useStepUp } from '../../session/step-up';
import styles from '../users/UsersScreen.module.css';
import { Users } from '../users/UsersScreen';
import { FormDialog, type FormField } from './FormDialog';
import { errorText, PlatformLayout } from './PlatformLayout';

const T = PLATFORM.store;

export function StoreScreen() {
  const { storeId }: { storeId?: string } = useParams({ strict: false });
  const [store, setStore] = useState<StoreView | null | 'missing'>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const { items } = await fetchStores();
      setStore(items.find((s) => s.id === storeId) ?? 'missing');
      setNotice('');
    } catch (error) {
      setNotice(errorText(error, PLATFORM.stores.loadFailed));
    }
  }, [storeId]);
  useEffect(() => {
    void load();
  }, [load]);

  const found = store !== null && store !== 'missing' ? store : null;
  return (
    <PlatformLayout path="/plataforma" title={found?.name ?? PLATFORM.nav.stores}>
      <p>
        <Link to="/plataforma">{PLATFORM.nav.stores}</Link>
      </p>
      <Notice tone="danger">{notice}</Notice>
      {store === 'missing' && <p>{T.notFound}</p>}
      {found && <Detail store={found} reload={load} />}
    </PlatformLayout>
  );
}

/** Un cambio que se confirma en un diálogo de campos. */
type Action = {
  title: string;
  help?: string;
  fields: readonly FormField[];
  submitLabel: string;
  send: (values: Record<string, string>) => Promise<unknown>;
  after?: () => void;
};

const REASON: readonly FormField[] = [{ name: 'reason', label: PLATFORM.reason }];

function Detail({ store, reload }: { store: StoreView; reload: () => Promise<void> }) {
  const [branches, setBranches] = useState<BranchView[] | null>(null);
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const stepUp = useStepUp();
  const users = useMemo(() => platformUsersApi(store.id), [store.id]);
  const suspended = store.status === 'SUSPENDED';

  const loadBranches = useCallback(async () => {
    try {
      setBranches((await fetchBranches(store.id)).items);
    } catch (error) {
      setNotice(errorText(error, T.failed));
    }
  }, [store.id]);
  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  const refresh = () => {
    void reload();
    void loadBranches();
  };

  const edit: Action = {
    title: T.edit,
    fields: [
      { name: 'name', label: PLATFORM.stores.name, initial: store.name },
      { name: 'slug', label: PLATFORM.stores.slug, initial: store.slug },
      { name: 'businessType', label: T.businessType, initial: store.businessType },
    ],
    submitLabel: T.editConfirm,
    send: (v) =>
      updateStore(store.id, {
        name: v.name!,
        slug: v.slug!.toLowerCase(),
        businessType: v.businessType!,
      }),
    after: refresh,
  };

  const status: Action = {
    title: suspended ? T.reactivate : T.suspend,
    ...(!suspended && { help: T.suspendHelp }),
    fields: REASON,
    submitLabel: suspended ? T.reactivateConfirm : T.suspendConfirm,
    send: (v) => setStoreStatus(store.id, suspended ? 'reactivate' : 'suspend', v.reason!),
    after: refresh,
  };

  const support: Action = {
    title: T.support,
    help: T.supportHelp,
    fields: REASON,
    submitLabel: T.supportConfirm,
    // Al guardar el token, las guardias llevan a la aplicación de la tienda.
    send: async (v) => {
      const session = await enterSupport(store.id, v.reason!);
      setSupportToken(session.accessToken, { id: session.store.id, name: session.store.name });
    },
  };

  const branchForm = (branch?: BranchView): Action => ({
    title: branch ? T.editBranch(branch.name) : T.newBranch,
    fields: [
      { name: 'code', label: T.branchCode, initial: branch?.code ?? '' },
      { name: 'name', label: T.branchName, initial: branch?.name ?? '' },
    ],
    submitLabel: branch ? T.editConfirm : PLATFORM.stores.createConfirm,
    send: (v) => {
      const body = { code: v.code!, name: v.name! };
      return branch ? updateBranch(store.id, branch.id, body) : createBranch(store.id, body);
    },
    after: refresh,
  });

  const branchStatus = (branch: BranchView): Action => ({
    title: branch.active ? T.deactivate(branch.name) : T.reactivateBranch(branch.name),
    fields: REASON,
    submitLabel: branch.active ? T.deactivateConfirm : T.reactivateConfirm,
    send: (v) =>
      setBranchActive(store.id, branch.id, branch.active ? 'deactivate' : 'reactivate', v.reason!),
    after: refresh,
  });

  return (
    <div className={styles.screen}>
      <p>
        {store.slug} · {PLATFORM.status[store.status]} · {store.businessType}
      </p>
      {suspended && <Notice tone="warning">{T.suspendedNotice}</Notice>}
      <div className={styles.actions}>
        <Button disabled={suspended} onClick={() => setAction(support)}>
          {T.support}
        </Button>
        <Button variant="secondary" onClick={() => setAction(edit)}>
          {T.edit}
        </Button>
        <Button variant="secondary" onClick={() => setAction(status)}>
          {suspended ? T.reactivate : T.suspend}
        </Button>
      </div>
      <Notice tone="danger">{notice}</Notice>

      <h2 className={styles.heading}>{T.branches}</h2>
      <div className={styles.toolbar}>
        <Button variant="secondary" onClick={() => setAction(branchForm())}>
          {T.newBranch}
        </Button>
      </div>
      {branches && (
        <table>
          <caption>{T.branches}</caption>
          <thead>
            <tr>
              {T.branchColumns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {branches.map((b) => (
              <tr key={b.id}>
                <td>{b.code}</td>
                <td>
                  {b.name} {b.isCentral && <span className={styles.muted}>{T.central}</span>}
                </td>
                <td>{b.active ? T.branchActive : T.branchInactive}</td>
                <td>
                  <div className={styles.actions}>
                    <Button variant="secondary" onClick={() => setAction(branchForm(b))}>
                      {T.editBranch(b.name)}
                    </Button>
                    {!b.isCentral && (
                      <Button variant="secondary" onClick={() => setAction(branchStatus(b))}>
                        {b.active ? T.deactivate(b.name) : T.reactivateBranch(b.name)}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 className={styles.heading}>{USERS.title}</h2>
      <Users api={users} />

      {action && (
        <FormDialog
          title={action.title}
          {...(action.help && { help: action.help })}
          fields={action.fields}
          submitLabel={action.submitLabel}
          failed={T.failed}
          onClose={() => setAction(null)}
          onSubmit={async (values) => {
            await stepUp.run(() => action.send(values));
            action.after?.();
          }}
        />
      )}
      {stepUp.dialog}
    </div>
  );
}
