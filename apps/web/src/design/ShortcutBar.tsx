import styles from './ShortcutBar.module.css';

export type ShortcutHint = { readonly keys: string; readonly action: string };

type ShortcutBarProps = {
  label: string;
  hints: readonly ShortcutHint[];
};

/**
 * Los atajos de la pantalla, siempre a la vista y en el mismo lugar (debajo del título). No es una
 * lista: en Inicio, cada ítem de lista lleva un enlace (e2e/back-button.spec.ts).
 */
export function ShortcutBar({ label, hints }: ShortcutBarProps) {
  if (hints.length === 0) return null;
  return (
    <p role="note" aria-label={label} className={styles.bar}>
      {hints.map((h, i) => (
        <span key={`${h.keys}-${i}`} className={styles.hint}>
          <kbd className={styles.key}>{h.keys}</kbd> {h.action}
        </span>
      ))}
    </p>
  );
}
