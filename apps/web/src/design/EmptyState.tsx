import type { ReactNode } from 'react';
import styles from './EmptyState.module.css';

type EmptyStateProps = {
  title: string;
  hint: string;
  /** Una acción que saca del estado vacío (opcional). */
  children?: ReactNode;
};

/** Estado vacío guiado: qué pasa y qué hacer, con la misma forma en todas las pantallas. */
export function EmptyState({ title, hint, children }: EmptyStateProps) {
  return (
    <div role="status" className={styles.empty}>
      <p className={styles.title}>{title}</p>
      <p className={styles.hint}>{hint}</p>
      {children}
    </div>
  );
}
