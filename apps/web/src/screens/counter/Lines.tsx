import { money, MoneyDecimal } from '@sisrep/shared';
import { useState } from 'react';
import type { SearchItem } from '../../api/counter';
import { formatBs } from '../../counter/format';
import styles from './Lines.module.css';

export interface Line {
  item: SearchItem;
  quantity: number;
}

const MAX_QUANTITY = 9999;

/** Líneas de una venta o cotización: un producto por línea (la API rechaza repetidos). */
export function useLines() {
  const [lines, setLines] = useState<Line[]>([]);

  return {
    lines,
    add: (item: SearchItem) => {
      setLines((before) =>
        before.some((l) => l.item.id === item.id)
          ? before.map((l) =>
              l.item.id === item.id
                ? { ...l, quantity: Math.min(l.quantity + 1, MAX_QUANTITY) }
                : l,
            )
          : [...before, { item, quantity: 1 }],
      );
    },
    setQuantity: (id: string, quantity: number) => {
      setLines((before) => before.map((l) => (l.item.id === id ? { ...l, quantity } : l)));
    },
    remove: (id: string) => {
      setLines((before) => before.filter((l) => l.item.id !== id));
    },
    clear: () => {
      setLines([]);
    },
  };
}

/**
 * Total para mostrar mientras se arma la venta: precio × cantidad, sin descuentos. El total que vale
 * es el de la respuesta de la API.
 */
export function estimatedTotal(lines: readonly Line[]): string {
  return lines
    .reduce((sum, l) => sum.plus(money(l.item.price ?? '0').times(l.quantity)), new MoneyDecimal(0))
    .toFixed(2);
}

type LinesTableProps = {
  caption: string;
  lines: readonly Line[];
  onQuantity: (id: string, quantity: number) => void;
  onRemove: (id: string) => void;
};

export function LinesTable({ caption, lines, onQuantity, onRemove }: LinesTableProps) {
  return (
    <table className={styles.table}>
      <caption className={styles.caption}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Repuesto</th>
          <th scope="col">Precio</th>
          <th scope="col">Cantidad</th>
          <th scope="col">Importe</th>
          <th scope="col">
            <span className={styles.hidden}>Acciones</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map(({ item, quantity }) => (
          <tr key={item.id}>
            <td>
              {item.name}
              <span className={styles.sku}>{item.sku}</span>
            </td>
            <td>{item.price === null ? '—' : formatBs(item.price)}</td>
            <td>
              <input
                className={styles.quantity}
                type="number"
                min={1}
                max={MAX_QUANTITY}
                step={1}
                inputMode="numeric"
                aria-label={`Cantidad de ${item.name}`}
                value={quantity}
                onChange={(event) => {
                  const value = Math.trunc(Number(event.target.value));
                  if (value >= 1 && value <= MAX_QUANTITY) onQuantity(item.id, value);
                }}
              />
            </td>
            <td>
              {item.price === null ? '—' : formatBs(money(item.price).times(quantity).toFixed(2))}
            </td>
            <td>
              <button
                type="button"
                className={styles.remove}
                aria-label={`Quitar ${item.name}`}
                onClick={() => onRemove(item.id)}
              >
                Quitar
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
