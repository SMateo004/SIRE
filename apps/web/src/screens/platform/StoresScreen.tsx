import type { StoreView } from '@sisrep/shared';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { createStore, fetchStores } from '../../api/platform';
import { PLATFORM } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { EmptyState } from '../../design/EmptyState';
import { Notice } from '../../design/Notice';
import { useStepUp } from '../../session/step-up';
import styles from '../users/UsersScreen.module.css';
import { FormDialog } from './FormDialog';
import { errorText, PlatformLayout } from './PlatformLayout';
import { type Secret, TemporaryPassword } from './TemporaryPassword';

const T = PLATFORM.stores;

export function StoresScreen() {
  return (
    <PlatformLayout path="/plataforma" title={PLATFORM.nav.stores}>
      <Stores />
    </PlatformLayout>
  );
}

function Stores() {
  const [rows, setRows] = useState<StoreView[] | null>(null);
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<Secret | null>(null);
  const stepUp = useStepUp();

  const load = useCallback(async () => {
    try {
      setRows((await fetchStores()).items);
      setNotice('');
    } catch (error) {
      setNotice(errorText(error, T.loadFailed));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <Button onClick={() => setCreating(true)}>{T.create}</Button>
      </div>
      <Notice tone="danger">{notice}</Notice>
      {rows?.length === 0 && <EmptyState title={T.empty} hint={T.emptyHint} />}
      {rows !== null && rows.length > 0 && (
        <table>
          <caption>{T.table}</caption>
          <thead>
            <tr>
              {T.columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>
                  <Link to="/plataforma/tiendas/$storeId" params={{ storeId: s.id }}>
                    {s.name}
                  </Link>
                </td>
                <td>{s.slug}</td>
                <td>{PLATFORM.status[s.status]}</td>
                <td>{s.branchCount}</td>
                <td>{s.userCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {creating && (
        <FormDialog
          title={T.create}
          fields={[
            { name: 'name', label: T.name },
            { name: 'slug', label: T.slug },
            { name: 'central', label: T.central, optional: true },
            { name: 'username', label: T.adminUsername },
            { name: 'fullName', label: T.adminName },
          ]}
          submitLabel={T.createConfirm}
          failed={T.createFailed}
          onClose={() => setCreating(false)}
          onSubmit={async (v) => {
            const created = await stepUp.run(() =>
              createStore({
                name: v.name!,
                slug: v.slug!.toLowerCase(),
                ...(v.central && { centralBranchName: v.central }),
                admin: { username: v.username!, fullName: v.fullName! },
              }),
            );
            setSecret({
              user: created.admin.username,
              password: created.temporaryPassword,
              expiresAt: created.expiresAt,
            });
            void load();
          }}
        />
      )}
      <TemporaryPassword secret={secret} onClose={() => setSecret(null)} />
      {stepUp.dialog}
    </div>
  );
}
