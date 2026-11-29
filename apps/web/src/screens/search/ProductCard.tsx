import { type ReactNode, useId } from 'react';
import type { EquivalentItem, SearchItem } from '../../api/counter';
import { formatBs, formatQuantity } from '../../counter/format';
import { totalStock } from '../../counter/rules';
import styles from './ProductCard.module.css';

type ProductCardProps = {
  item: SearchItem | EquivalentItem;
  /** producto.ver_costo: el costo real se muestra solo con este permiso, aunque llegue. */
  showCost: boolean;
  children?: ReactNode;
};

/** Un producto con precio, stock y ubicación por sucursal (CLAUDE.md §7). */
export function ProductCard({ item, showCost, children }: ProductCardProps) {
  const titleId = useId();
  const realCost = 'realCost' in item ? item.realCost : null;

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <div className={styles.heading}>
        <h3 id={titleId} className={styles.name}>
          {item.name}
        </h3>
        <p className={styles.price}>
          {item.price === null ? 'Precio pendiente: no se puede vender' : formatBs(item.price)}
        </p>
      </div>
      <p className={styles.meta}>
        {[
          item.sku,
          item.brand?.name,
          item.matchedCode && `${item.matchedCode.type} ${item.matchedCode.code}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {item.compatibility.status === 'COMPATIBLE' && (
        <p className={styles.compatible}>
          {item.compatibility.notes ? `Compatible · ${item.compatibility.notes}` : 'Compatible'}
        </p>
      )}
      {showCost && realCost != null && (
        <p className={styles.meta}>Costo real: {formatBs(realCost)}</p>
      )}
      {totalStock(item) === 0 && <p className={styles.empty}>Sin stock en ninguna sucursal</p>}
      {item.stock.length > 0 && (
        <table className={styles.stock}>
          <caption className={styles.hidden}>Stock por sucursal</caption>
          <thead>
            <tr>
              <th scope="col">Sucursal</th>
              <th scope="col">Cantidad</th>
              <th scope="col">Ubicación</th>
            </tr>
          </thead>
          <tbody>
            {item.stock.map((s) => (
              <tr key={s.branchId}>
                <td>{s.branchName}</td>
                <td>{formatQuantity(s.quantity)}</td>
                <td>{s.location ?? <span className={styles.muted}>Sin permiso</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {children}
    </article>
  );
}
