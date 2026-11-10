import type { ReactNode } from 'react';
import styles from './Notice.module.css';

type NoticeProps = {
  tone?: 'warning' | 'danger' | 'success';
  children?: ReactNode;
};

/** Montarlo vacío antes de que haya mensaje: un lector de pantalla anuncia los cambios de una región ya presente. */
export function Notice({ tone = 'warning', children }: NoticeProps) {
  return (
    <div role="alert" className={styles.notice} data-tone={tone}>
      {children}
    </div>
  );
}
