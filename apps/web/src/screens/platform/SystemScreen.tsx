import { useEffect, useState } from 'react';
import { fetchSystemStatus, type SystemStatus } from '../../api/system';
import { SYSTEM_STATUS as T } from '../../copy/glossary';
import { Notice } from '../../design/Notice';
import { formatWhen } from '../transfer/transfer-rules';
import styles from '../home/HomeScreen.module.css';
import { PlatformLayout } from './PlatformLayout';

interface Warning {
  tone: 'danger' | 'warning';
  text: string;
}

/** Lo que hay que mirar ya: respaldo y verificación semanal. Vacío si no hay nada que avisar. */
function statusWarnings(status: SystemStatus): Warning[] {
  const warnings: Warning[] = [];
  const { backup, verification } = status;
  if (backup.state === 'stale') {
    warnings.push({ tone: 'danger', text: T.backupStale(status.staleAfterHours) });
  }
  if (backup.state === 'missing') warnings.push({ tone: 'danger', text: T.backupMissing });
  // Sin carpeta tampoco hay verificación que leer: un solo aviso por la misma causa.
  if (backup.state === 'unconfigured') {
    warnings.push({ tone: 'warning', text: T.backupUnconfigured });
  }
  if (verification.state === 'failed') {
    warnings.push({ tone: 'danger', text: T.verificationFailed });
  }
  if (verification.state === 'stale') {
    warnings.push({
      tone: 'warning',
      text: T.verificationStale(status.verificationStaleAfterDays),
    });
  }
  return warnings;
}

export function SystemScreen() {
  return (
    <PlatformLayout path="/plataforma/sistema" title={T.title}>
      <Status />
    </PlatformLayout>
  );
}

function Status() {
  const [status, setStatus] = useState<SystemStatus | null | 'failed'>(null);
  useEffect(() => {
    let mounted = true;
    fetchSystemStatus().then(
      (s) => mounted && setStatus(s),
      () => mounted && setStatus('failed'),
    );
    return () => {
      mounted = false;
    };
  }, []);

  if (status === 'failed') return <p className={styles.note}>{T.loadFailed}</p>;
  return status === null ? null : <Rows status={status} />;
}

function verificationText({ state, at }: SystemStatus['verification']): string {
  if (state === 'missing' || state === 'unconfigured') return T.verification[state];
  return at ? T.verification[state](formatWhen(at)) : T.verification.missing;
}

function Rows({ status }: { status: SystemStatus }) {
  const { backup, verification, errors } = status;
  const age = backup.ageHours === null ? '' : T.hours(backup.ageHours);
  return (
    <>
      {statusWarnings(status).map((w) => (
        <Notice key={w.text} tone={w.tone}>
          {w.text}
        </Notice>
      ))}
      <dl className={styles.statusList}>
        <dt>{T.rows.backup}</dt>
        <dd>
          {backup.state === 'ok'
            ? T.backup.ok(age)
            : backup.state === 'stale'
              ? T.backup.stale(age)
              : T.backup[backup.state]}
        </dd>
        <dt>{T.rows.verification}</dt>
        <dd>{verificationText(verification)}</dd>
        <dt>{T.rows.errors}</dt>
        <dd>
          {errors.state === 'attention'
            ? T.errors.attention(errors.count24h)
            : T.errors[errors.state]}
        </dd>
      </dl>
    </>
  );
}
