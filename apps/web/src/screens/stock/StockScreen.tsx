import { useCallback, useEffect, useState } from 'react';
import { fetchStockPage, type StockPage } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatQuantity } from '../../counter/format';
import { Button } from '../../design/Button';
import { Notice } from '../../design/Notice';
import { CounterLayout } from '../counter/CounterLayout';
import styles from './StockScreen.module.css';

export function StockScreen() {
  return <CounterLayout path="/stock">{() => <StockList />}</CounterLayout>;
}

type Row = StockPage['items'][number];

/**
 * GET /stock sin producto, de a 100 filas [SUPUESTO IC-18]: cada página sigue a la anterior con su
 * nextCursor. Si la API rechaza el cursor (422), se vuelve a la primera página.
 */
function StockList() {
  const [rows, setRows] = useState<Row[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);

  const load = useCallback(async (cursor: string | null) => {
    setLoading(true);
    setNotice('');
    try {
      const page = await fetchStockPage(cursor);
      setRows((before) => (cursor ? [...before, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
      setDone(page.nextCursor === null);
      setStale(false);
    } catch (error) {
      setNotice(error instanceof ApiError ? error.message : 'No se pudo cargar el stock.');
      setStale(error instanceof ApiError && error.code === 'INVALID_CURSOR');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <div className={styles.screen}>
      <Notice tone="danger">{notice}</Notice>
      <table className={styles.table}>
        <caption className={styles.caption}>Stock por sucursal</caption>
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col">SKU</th>
            <th scope="col">Sucursal</th>
            <th scope="col">Cantidad</th>
            <th scope="col">Ubicación</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.productId}|${r.branchId}`}>
              <td>{r.productName}</td>
              <td>{r.sku}</td>
              <td>{r.branchName}</td>
              <td>{formatQuantity(r.quantity)}</td>
              <td>{r.location}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {stale ? (
        <Button variant="secondary" loading={loading} onClick={() => void load(null)}>
          Volver a la primera página
        </Button>
      ) : nextCursor ? (
        <Button variant="secondary" loading={loading} onClick={() => void load(nextCursor)}>
          Cargar más
        </Button>
      ) : (
        done && <p role="status">Se mostraron todas las filas ({rows.length}).</p>
      )}
    </div>
  );
}
