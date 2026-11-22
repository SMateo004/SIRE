import { useState } from 'react';
import {
  type Allocation,
  createPurchase,
  type ExtraCostKind,
  type Me,
  type PurchaseInput,
  type SearchItem,
} from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatBs } from '../../counter/format';
import { canSeePurchaseCost, previewRealCosts } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { ProductPicker } from '../counter/ProductPicker';
import styles from './PurchaseScreen.module.css';

export function PurchaseScreen() {
  return (
    <CounterLayout path="/compra" needsBranch>
      {(me) => <Purchase me={me} />}
    </CounterLayout>
  );
}

interface Line {
  item: SearchItem;
  quantity: string;
  unitCost: string;
  location: string;
}

interface Extra {
  key: number;
  kind: ExtraCostKind;
  amount: string;
  allocation: Allocation;
}

const KIND_LABELS: Record<ExtraCostKind, string> = {
  FREIGHT: 'Flete',
  CUSTOMS: 'Aduana',
  OTHER: 'Otro',
};
const ALLOCATION_LABELS: Record<Allocation, string> = {
  BY_VALUE: 'Por valor',
  BY_UNIT: 'Por unidad',
};

type Result = { realCosts: { name: string; cost: string }[] | null } | null;

/**
 * Ingreso de mercadería en la sucursal activa con flete, aduana u otros costos (CLAUDE.md §2.4).
 * El costo real se ve con producto.ver_costo o compra.registrar_costo (C-7): la vista previa usa las mismas funciones de
 * @sisrep/shared que la API, y el valor que vale es el que la API devuelve al registrar.
 */
function Purchase({ me }: { me: Me }) {
  const showCost = canSeePurchaseCost(me.permissions);
  const branch = me.branches.find((b) => b.id === me.activeBranchId);
  const [supplier, setSupplier] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<Result>(null);
  const [sending, setSending] = useState(false);

  const preview = showCost ? previewRealCosts(lines, extras) : null;

  function add(item: SearchItem) {
    setResult(null);
    setLines((before) =>
      before.some((l) => l.item.id === item.id)
        ? before
        : [...before, { item, quantity: '1', unitCost: '', location: '' }],
    );
  }

  const update = (id: string, change: Partial<Line>) =>
    setLines((before) => before.map((l) => (l.item.id === id ? { ...l, ...change } : l)));

  const updateExtra = (key: number, change: Partial<Extra>) =>
    setExtras((before) => before.map((e) => (e.key === key ? { ...e, ...change } : e)));

  async function submit() {
    if (lines.length === 0) {
      setNotice('Agrega al menos un repuesto.');
      return;
    }
    setNotice('');
    setSending(true);
    const supplierName = supplier.trim();
    const input: PurchaseInput = {
      branchId: me.activeBranchId!,
      ...(supplierName !== '' && { supplierName }),
      items: lines.map((l) => ({
        productId: l.item.id,
        quantity: l.quantity.trim(),
        unitCost: l.unitCost.trim(),
        ...(l.location.trim() !== '' && { location: l.location.trim() }),
      })),
      extraCosts: extras.map((e) => ({
        kind: e.kind,
        amount: e.amount.trim(),
        allocation: e.allocation,
      })),
    };
    try {
      const saved = await createPurchase(input);
      const names = new Map(lines.map((l) => [l.item.id, l.item.name]));
      setResult({
        realCosts: showCost
          ? saved.items
              .filter((i) => i.realUnitCost !== undefined)
              .map((i) => ({ name: names.get(i.productId) ?? i.productId, cost: i.realUnitCost! }))
          : null,
      });
      setLines([]);
      setExtras([]);
      setSupplier('');
    } catch (error) {
      setNotice(error instanceof ApiError ? error.message : 'No se pudo registrar la compra.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.screen}>
      <p>Ingresa en {branch?.name ?? 'la sucursal activa'}.</p>
      <Field
        label="Proveedor (opcional)"
        value={supplier}
        maxLength={200}
        onChange={(event) => setSupplier(event.target.value)}
      />
      <ProductPicker
        label="Agregar repuesto a la compra"
        onPick={add}
        onlySellable={false}
        autoFocus
      />
      {lines.length > 0 && (
        <table className={styles.table}>
          <caption className={styles.caption}>Líneas de la compra</caption>
          <thead>
            <tr>
              <th scope="col">Repuesto</th>
              <th scope="col">Cantidad</th>
              <th scope="col">Costo unitario (Bs)</th>
              <th scope="col">Ubicación</th>
              {showCost && <th scope="col">Costo real (vista previa)</th>}
              <th scope="col">
                <span className={styles.hidden}>Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, index) => (
              <tr key={l.item.id}>
                <td>
                  {l.item.name}
                  <span className={styles.sku}>{l.item.sku}</span>
                </td>
                <td>
                  <input
                    className={styles.input}
                    inputMode="numeric"
                    aria-label={`Cantidad de ${l.item.name}`}
                    value={l.quantity}
                    onChange={(event) => update(l.item.id, { quantity: event.target.value })}
                  />
                </td>
                <td>
                  <input
                    className={styles.input}
                    inputMode="decimal"
                    aria-label={`Costo unitario de ${l.item.name} (Bs)`}
                    value={l.unitCost}
                    onChange={(event) => update(l.item.id, { unitCost: event.target.value })}
                  />
                </td>
                <td>
                  <input
                    className={styles.input}
                    aria-label={`Ubicación de ${l.item.name}`}
                    placeholder="La de la sucursal"
                    maxLength={60}
                    value={l.location}
                    onChange={(event) => update(l.item.id, { location: event.target.value })}
                  />
                </td>
                {showCost && (
                  <td>
                    {preview ? (
                      formatBs(preview[index]!, 4)
                    ) : (
                      <span className={styles.muted}>Completa cantidad y costo</span>
                    )}
                  </td>
                )}
                <td>
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Quitar ${l.item.name}`}
                    onClick={() => setLines((before) => before.filter((x) => x !== l))}
                  >
                    Quitar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <section className={styles.extras} aria-labelledby="adicionales">
        <h2 id="adicionales" className={styles.subtitle}>
          Costos adicionales
        </h2>
        {extras.map((e, index) => (
          <div key={e.key} className={styles.extra}>
            <Select
              label={`Tipo del costo adicional ${index + 1}`}
              value={e.kind}
              onChange={(event) =>
                updateExtra(e.key, { kind: event.target.value as ExtraCostKind })
              }
            >
              {Object.entries(KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Field
              label={`Importe del costo adicional ${index + 1} (Bs)`}
              inputMode="decimal"
              value={e.amount}
              onChange={(event) => updateExtra(e.key, { amount: event.target.value })}
            />
            <Select
              label={`Reparto del costo adicional ${index + 1}`}
              value={e.allocation}
              onChange={(event) =>
                updateExtra(e.key, { allocation: event.target.value as Allocation })
              }
            >
              {Object.entries(ALLOCATION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Button
              variant="secondary"
              aria-label={`Quitar el costo adicional ${index + 1}`}
              onClick={() => setExtras((before) => before.filter((x) => x.key !== e.key))}
            >
              Quitar
            </Button>
          </div>
        ))}
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setExtras((before) => [
                ...before,
                { key: nextKey, kind: 'FREIGHT', amount: '', allocation: 'BY_VALUE' },
              ]);
              setNextKey((k) => k + 1);
            }}
          >
            Agregar costo adicional
          </Button>
        </div>
      </section>
      <Notice tone="danger">{notice}</Notice>
      <div>
        <Button loading={sending} onClick={() => void submit()}>
          Registrar compra
        </Button>
      </div>
      {result && (
        <div className={styles.result} role="status">
          <p>Compra registrada.</p>
          {result.realCosts && (
            <ul aria-label="Costo real por unidad">
              {result.realCosts.map((r) => (
                <li key={r.name}>
                  {r.name}: {formatBs(r.cost, 4)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
