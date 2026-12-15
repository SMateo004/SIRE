import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { relocateProduct, type Me, type StockPage } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { adjustStock, fetchMovements, type Kardex } from '../../api/stock';
import { formatDateTime, formatQuantity } from '../../counter/format';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import styles from './StockScreen.module.css';

const TYPE_NAMES: Record<string, string> = {
  PURCHASE_ENTRY: 'Compra',
  SALE_EXIT: 'Venta',
  ADJUSTMENT: 'Ajuste',
  RETURN: 'Devolución',
  CANCELLATION: 'Anulación',
  INITIAL_STOCK: 'Stock inicial',
  RELOCATION: 'Cambio de ubicación',
  TRANSFER_OUT: 'Envío a otra sucursal',
  TRANSIT_IN: 'Entra en tránsito',
  TRANSIT_OUT: 'Sale de tránsito',
  TRANSFER_IN: 'Recepción de otra sucursal',
};

const dayInBolivia = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date(iso));

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

/**
 * Historial de movimientos de un producto en una sucursal, con filtros por tipo y fecha, y las dos
 * acciones sobre el saldo: cambiar de ubicación y ajustar con motivo. Los permisos los hace cumplir
 * el servidor; aquí solo se ocultan los formularios que no le corresponden al usuario.
 */
export function StockMovements({
  me,
  row,
  onClose,
  onChanged,
}: {
  me: Me;
  row: StockPage['items'][number];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<Kardex | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [place, setPlace] = useState('');
  const [placeReason, setPlaceReason] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const { productId, branchId } = row;

  const load = useCallback(async () => {
    try {
      setData(await fetchMovements(productId, branchId));
    } catch (failure) {
      setError(message(failure, 'No se pudo cargar el historial.'));
    }
  }, [productId, branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (event: FormEvent, action: () => Promise<string>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setDone('');
    try {
      setDone(await action());
      await load();
      onChanged();
    } catch (failure) {
      setError(message(failure, 'No se pudo guardar.'));
    } finally {
      setSaving(false);
    }
  };

  const relocate = (event: FormEvent) =>
    void save(event, async () => {
      const moved = await relocateProduct({
        productId,
        branchId,
        location: place,
        reason: placeReason,
      });
      setPlace('');
      setPlaceReason('');
      return `Ubicación cambiada a ${moved.to}.`;
    });

  const adjust = (event: FormEvent) =>
    void save(event, async () => {
      const result = await adjustStock({ productId, branchId, quantity, reason });
      setQuantity('');
      setReason('');
      return `Ajuste guardado. Quedan ${formatQuantity(result.stockAfter)}.`;
    });

  const shown = (data?.movements ?? []).filter((m) => {
    const day = dayInBolivia(m.createdAt);
    return (type === '' || m.type === type) && (!from || day >= from) && (!to || day <= to);
  });
  const types = [...new Set((data?.movements ?? []).map((m) => m.type))];
  const title = `Historial de movimientos: ${row.productName} (${row.branchName})`;

  return (
    <section className={styles.panel} aria-label={title}>
      <h2>{title}</h2>
      <Button variant="secondary" type="button" onClick={onClose}>
        Cerrar historial
      </Button>
      <Notice tone="danger">{error}</Notice>
      {done && <p role="status">{done}</p>}
      {data === null ? (
        !error && <p role="status">Cargando…</p>
      ) : (
        <>
          <p>Saldo actual: {formatQuantity(data.stock)}</p>
          <div className={styles.filters}>
            <Select label="Tipo" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Todos</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {TYPE_NAMES[t] ?? t}
                </option>
              ))}
            </Select>
            <Field
              label="Desde"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <Field label="Hasta" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <table>
            <caption>Movimientos</caption>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Tipo</th>
                <th scope="col">Cantidad</th>
                <th scope="col">Ubicación</th>
                <th scope="col">Motivo</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => (
                <tr key={m.id}>
                  <td>{formatDateTime(m.createdAt)}</td>
                  <td>{TYPE_NAMES[m.type] ?? m.type}</td>
                  <td>{formatQuantity(m.quantity)}</td>
                  <td>{m.location}</td>
                  <td>{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p role="status">No hay movimientos con esos filtros.</p>}
        </>
      )}
      {me.permissions.includes('stock.reubicar') && (
        <form className={styles.filters} aria-label="Cambiar ubicación" onSubmit={relocate}>
          <Field
            label="Ubicación nueva"
            required
            maxLength={60}
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          />
          <Field
            label="Motivo del cambio"
            required
            maxLength={500}
            value={placeReason}
            onChange={(e) => setPlaceReason(e.target.value)}
          />
          <Button type="submit" variant="secondary" loading={saving}>
            Cambiar ubicación
          </Button>
        </form>
      )}
      {me.permissions.includes('stock.ajustar') && (
        <form className={styles.filters} aria-label="Ajustar stock" onSubmit={adjust}>
          <Field
            label="Cantidad (+ entra, − sale)"
            required
            inputMode="numeric"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value.replace('−', '-'))}
          />
          <Field
            label="Motivo (conteo, merma…)"
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button type="submit" variant="secondary" loading={saving}>
            Guardar ajuste
          </Button>
        </form>
      )}
    </section>
  );
}
