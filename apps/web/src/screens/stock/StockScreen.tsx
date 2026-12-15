import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchStockPage,
  type Me,
  type StockPage,
  type StockQuery,
  type StockSort,
} from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatQuantity } from '../../counter/format';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { StockMovements } from './StockMovements';
import styles from './StockScreen.module.css';

export function StockScreen() {
  return <CounterLayout path="/stock">{(me) => <StockList me={me} />}</CounterLayout>;
}

type Row = StockPage['items'][number];

/** Espera tras la última tecla antes de pedir la lista filtrada. */
export const STOCK_FILTER_DELAY_MS = 300;

const COLUMNS: { sort: StockSort; label: string }[] = [
  { sort: 'product', label: 'Producto' },
  { sort: 'sku', label: 'SKU' },
  { sort: 'branch', label: 'Sucursal' },
  { sort: 'quantity', label: 'Cantidad' },
  { sort: 'location', label: 'Ubicación' },
];

interface Filters {
  q: string;
  branchId: string;
  location: string;
  inStock: boolean;
}

const NO_FILTERS: Filters = { q: '', branchId: '', location: '', inStock: false };

/**
 * GET /stock sin producto, de a 100 filas [SUPUESTO IC-18], con filtros y orden que aplica el
 * servidor. Cada página sigue a la anterior con su nextCursor; si cambian filtros u orden, se
 * vuelve a la primera página. Si la API rechaza el cursor (422), también.
 */
function StockList({ me }: { me: Me }) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<{ by: StockSort; dir: 'asc' | 'desc' }>({
    by: 'product',
    dir: 'asc',
  });
  const [rows, setRows] = useState<Row[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const [open, setOpen] = useState<Row | null>(null);
  // Solo vale la respuesta de la última consulta: una lenta de un filtro anterior no pisa la lista.
  const request = useRef(0);

  const query: StockQuery = { ...filters, sort: sort.by, dir: sort.dir };
  const queryKey = JSON.stringify(query);

  const load = useCallback(async (cursor: string | null, current: StockQuery) => {
    const id = ++request.current;
    setLoading(true);
    setNotice('');
    try {
      const page = await fetchStockPage(cursor, 100, current);
      if (id !== request.current) return;
      setRows((before) => (cursor ? [...before, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
      setDone(page.nextCursor === null);
      setStale(false);
    } catch (error) {
      if (id !== request.current) return;
      setNotice(error instanceof ApiError ? error.message : 'No se pudo cargar el stock.');
      setStale(error instanceof ApiError && error.code === 'INVALID_CURSOR');
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  // La primera carga va sin espera; después, cada cambio de filtro u orden espera la última tecla.
  const first = useRef(true);
  useEffect(() => {
    const current = JSON.parse(queryKey) as StockQuery;
    if (first.current) {
      first.current = false;
      void load(null, current);
      return;
    }
    const timer = setTimeout(() => void load(null, current), STOCK_FILTER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [queryKey, load]);

  const edit = (change: Partial<Filters>) => setFilters((before) => ({ ...before, ...change }));
  const sortBy = (by: StockSort) =>
    setSort((before) =>
      before.by === by ? { by, dir: before.dir === 'asc' ? 'desc' : 'asc' } : { by, dir: 'asc' },
    );
  const filtered =
    filters.q.trim() !== '' ||
    filters.branchId !== '' ||
    filters.location.trim() !== '' ||
    filters.inStock;

  return (
    <div className={styles.screen}>
      <form
        className={styles.filters}
        aria-label="Filtros de stock"
        onSubmit={(event) => {
          event.preventDefault();
          void load(null, query);
        }}
      >
        <Field
          label="Buscar (nombre, SKU o código)"
          type="search"
          maxLength={100}
          value={filters.q}
          onChange={(event) => edit({ q: event.target.value })}
        />
        <Select
          label="Sucursal"
          value={filters.branchId}
          onChange={(event) => edit({ branchId: event.target.value })}
        >
          <option value="">Todas</option>
          {me.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Field
          label="Ubicación (empieza con)"
          maxLength={60}
          value={filters.location}
          onChange={(event) => edit({ location: event.target.value })}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={filters.inStock}
            onChange={(event) => edit({ inStock: event.target.checked })}
          />
          Solo con stock
        </label>
        {filtered && (
          <Button variant="secondary" type="button" onClick={() => setFilters(NO_FILTERS)}>
            Quitar filtros
          </Button>
        )}
      </form>
      <Notice tone="danger">{notice}</Notice>
      <table>
        <caption>Stock por sucursal</caption>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.sort}
                scope="col"
                aria-sort={
                  sort.by === c.sort ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
                }
              >
                <button type="button" className={styles.sort} onClick={() => sortBy(c.sort)}>
                  {c.label}
                  <span aria-hidden="true">
                    {sort.by === c.sort ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.productId}|${r.branchId}`}>
              <td>
                <button
                  type="button"
                  className={styles.product}
                  title="Ver historial de movimientos"
                  onClick={() => setOpen(r)}
                >
                  {r.productName}
                </button>
              </td>
              <td>{r.sku}</td>
              <td>{r.branchName}</td>
              <td>{formatQuantity(r.quantity)}</td>
              <td>{r.location}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {open && (
        <StockMovements
          key={`${open.productId}|${open.branchId}`}
          me={me}
          row={open}
          onClose={() => setOpen(null)}
          onChanged={() => void load(null, query)}
        />
      )}
      {stale ? (
        <Button variant="secondary" loading={loading} onClick={() => void load(null, query)}>
          Volver a la primera página
        </Button>
      ) : nextCursor ? (
        <Button variant="secondary" loading={loading} onClick={() => void load(nextCursor, query)}>
          Cargar más
        </Button>
      ) : (
        done &&
        (rows.length === 0 && filtered ? (
          <p role="status">Ninguna fila cumple los filtros.</p>
        ) : (
          <p role="status">Se mostraron todas las filas ({rows.length}).</p>
        ))
      )}
    </div>
  );
}
