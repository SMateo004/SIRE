import type { platformAuditResponse } from '@sisrep/shared';
import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { fetchPlatformAudit } from '../../api/platform';
import { PLATFORM } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Notice } from '../../design/Notice';
import { formatWhen } from '../transfer/transfer-rules';
import styles from '../users/UsersScreen.module.css';
import { errorText, PlatformLayout } from './PlatformLayout';

const T = PLATFORM.audit;
type Event = z.infer<typeof platformAuditResponse>['items'][number];

export function PlatformAuditScreen() {
  return (
    <PlatformLayout path="/plataforma/auditoria" title={PLATFORM.nav.audit}>
      <Events />
    </PlatformLayout>
  );
}

function Events() {
  const [rows, setRows] = useState<Event[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async (from?: string) => {
    try {
      const page = await fetchPlatformAudit(from);
      setRows((current) => (from ? [...(current ?? []), ...page.items] : page.items));
      setCursor(page.nextCursor);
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
      <Notice tone="danger">{notice}</Notice>
      {rows?.length === 0 && <p className={styles.muted}>{T.empty}</p>}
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
            {rows.map((e) => (
              <tr key={e.id}>
                <td>{formatWhen(e.occurredAt)}</td>
                <td>{e.admin?.username ?? T.server}</td>
                <td>{e.action}</td>
                <td>{e.store?.name ?? T.noStore}</td>
                <td>{e.reason ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {cursor && (
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => void load(cursor)}>
            {T.more}
          </Button>
        </div>
      )}
    </div>
  );
}
