import styles from './MissingList.module.css';

type MissingListProps = {
  /** «Para crear el producto falta:», «Para registrar la compra falta:». */
  intro: string;
  items: readonly string[];
};

/** Lo que falta para la acción principal, junto a su botón. Sin nada que falte no ocupa lugar. */
export function MissingList({ intro, items }: MissingListProps) {
  if (items.length === 0) return null;
  return (
    <div className={styles.missing}>
      <p>{intro}</p>
      <ul aria-label="Falta completar">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
