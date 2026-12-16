import { type ReactNode, useId } from 'react';
import type { EquivalentItem, SearchItem } from '../../api/counter';
import { formatBs, formatCreated, formatQuantity } from '../../counter/format';
import { totalStock } from '../../counter/rules';
import { Icon } from '../../design/Icon';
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
  const total = totalStock(item);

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
      <p className={styles.created}>{formatCreated(item.createdAt, item.createdBy)}</p>
      {item.compatibility.status === 'COMPATIBLE' && (
        <p className={styles.compatible}>
          <Icon name="check" />
          {item.compatibility.notes ? `Compatible · ${item.compatibility.notes}` : 'Compatible'}
        </p>
      )}
      {showCost && realCost != null && (
        <p className={styles.meta}>Costo real: {formatBs(realCost)}</p>
      )}
      {/* Insignia de stock: color, icono y texto (nunca solo el color). */}
      {total === 0 ? (
        <p className={styles.badge} data-stock="none">
          <Icon name="cross" />
          Sin stock en ninguna sucursal
        </p>
      ) : (
        <p className={styles.badge} data-stock="some">
          <Icon name="check" />
          {`En stock: ${formatQuantity(String(total))}`}
        </p>
      )}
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
                <td>
                  {s.location === null ? (
                    <span className={styles.muted}>Sin permiso</span>
                  ) : (
                    <Location code={s.location} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {children}
    </article>
  );
}

/** La ubicación física, destacada para encontrar la pieza en el estante. */
export function Location({ code }: { code: string }) {
  return (
    <span className={styles.location}>
      <Icon name="pin" />
      {code}
    </span>
  );
}
