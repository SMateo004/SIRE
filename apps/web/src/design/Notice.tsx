import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './Notice.module.css';

type Tone = 'warning' | 'danger' | 'success';

type NoticeProps = {
  tone?: Tone;
  children?: ReactNode;
};

// El tono no depende solo del color: cada uno lleva su icono y su borde.
const ICONS: Record<Tone, IconName> = { warning: 'alert', danger: 'cross', success: 'check' };

/** Montarlo vacío antes de que haya mensaje: un lector de pantalla anuncia los cambios de una región ya presente. */
export function Notice({ tone = 'warning', children }: NoticeProps) {
  const empty =
    children === undefined || children === null || children === '' || children === false;
  return (
    <div role="alert" className={styles.notice} data-tone={tone}>
      {!empty && (
        <>
          <Icon name={ICONS[tone]} />
          <div className={styles.text}>{children}</div>
        </>
      )}
    </div>
  );
}
