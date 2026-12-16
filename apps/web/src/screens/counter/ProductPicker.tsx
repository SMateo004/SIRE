import { EMPTY } from '../../copy/glossary';
import { type Ref, useEffect, useId, useRef, useState } from 'react';
import { searchCatalog, type SearchItem } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatBs, formatQuantity } from '../../counter/format';
import { totalStock } from '../../counter/rules';
import { Field } from '../../design/Field';
import styles from './ProductPicker.module.css';

type ProductPickerProps = {
  label: string;
  onPick: (item: SearchItem) => void;
  /** Venta y cotización: sin precio aprobado no se puede elegir (F13). Compra: sí. */
  onlySellable?: boolean;
  autoFocus?: boolean;
  /** Para devolverle el cursor, por ejemplo después de cobrar. */
  inputRef?: Ref<HTMLInputElement>;
  /**
   * Sugerencias al escribir, sin Enter (Productos). En venta, cotización y compra no: ahí Enter busca
   * y el segundo Enter agrega, y una lista que cambia sola bajo los dedos haría agregar otra cosa.
   */
  suggest?: boolean;
};

/** Espera desde la última tecla antes de sugerir, y largo mínimo del texto. */
export const SUGGEST_DELAY_MS = 250;
export const SUGGEST_MIN_LENGTH = 2;

/**
 * Combobox para el mostrador: escribir, Enter busca, Enter agrega la opción activa; las flechas la
 * mueven y Escape cierra. Con `suggest`, la lista aparece sola al escribir y Enter elige. El foco no
 * sale del cuadro (patrón combobox con aria-activedescendant).
 */
export function ProductPicker({
  label,
  onPick,
  onlySellable = true,
  autoFocus = false,
  inputRef,
  suggest = false,
}: ProductPickerProps) {
  const listId = useId();
  const [text, setText] = useState('');
  const [searched, setSearched] = useState<string | null>(null);
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const selectable = (i: SearchItem) => !onlySellable || i.price !== null;

  async function search(q: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    try {
      const page = await searchCatalog(q, { signal: controller.signal, facets: 'none' });
      setItems(page.items);
      setSearched(q);
      setActive(page.items.findIndex(selectable));
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause instanceof ApiError ? cause.message : 'No se pudo buscar.');
    }
  }

  // Sugerir: después de una pausa al escribir, busca lo escrito (la búsqueda anterior se cancela).
  useEffect(() => {
    if (!suggest) return;
    const q = text.trim();
    if (q.length < SUGGEST_MIN_LENGTH || q === searched) return;
    const timer = setTimeout(() => void search(q), SUGGEST_DELAY_MS);
    return () => clearTimeout(timer);
    // search cambia en cada render; lo que dispara es el texto.
  }, [suggest, text, searched]);

  function pick(item: SearchItem) {
    if (!selectable(item)) return;
    onPick(item);
    setText('');
    setItems(null);
    setSearched(null);
    setActive(-1);
  }

  function move(step: 1 | -1) {
    if (!items) return;
    for (let i = active + step; i >= 0 && i < items.length; i += step) {
      if (selectable(items[i]!)) return setActive(i);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Escape') {
      setItems(null);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const q = text.trim();
      const current = items?.[active];
      if (items && searched === q && current) pick(current);
      else if (q !== '') void search(q);
    }
  }

  const open = items !== null && items.length > 0;
  const optionId = (index: number) => `${listId}-${index}`;

  return (
    <div className={styles.picker}>
      <Field
        label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        ref={inputRef}
        value={text}
        error={error}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {items !== null && items.length === 0 && (
        <p role="status">{EMPTY.search.title(searched ?? '')}</p>
      )}
      <ul id={listId} role="listbox" aria-label={label} hidden={!open} className={styles.list}>
        {open &&
          items.map((item, index) => (
            <li
              key={item.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              aria-disabled={!selectable(item) || undefined}
              className={styles.option}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(item);
              }}
            >
              <span className={styles.name}>{item.name}</span>
              <span className={styles.detail}>
                {item.sku} · {item.price === null ? 'Precio pendiente' : formatBs(item.price)} ·
                stock {formatQuantity(String(totalStock(item)))}
              </span>
            </li>
          ))}
      </ul>
    </div>
  );
}
