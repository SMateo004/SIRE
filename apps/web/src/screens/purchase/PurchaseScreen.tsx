import { RemoveButton } from '../../design/RemoveButton';
import { MissingList } from '../../design/MissingList';
import { EmptyState } from '../../design/EmptyState';
import { EMPTY, PURCHASE, RULES, SHORTCUTS } from '../../copy/glossary';
import { useRef, useState } from 'react';
import {
  type Allocation,
  createPurchase,
  type ExtraCostKind,
  type MarginWarning,
  type Me,
  previewPurchaseMargins,
  type PurchaseInput,
  type SearchItem,
} from '../../api/counter';
import { ApiError } from '../../api/errors';
import { formatBs, formatPrice } from '../../counter/format';
import {
  canSeePurchaseCost,
  cashAmount,
  moneyInput,
  previewRealCosts,
  rateToPercent,
} from '../../counter/rules';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { ProductPicker } from '../counter/ProductPicker';
import {
  chosenLocation,
  type LocationChoice,
  LocationPicker,
  NO_LOCATION,
  useZones,
} from '../product/LocationPicker';
import styles from './PurchaseScreen.module.css';

export function PurchaseScreen() {
  return (
    <CounterLayout path="/compra" needsBranch shortcuts={[SHORTCUTS.addPart, SHORTCUTS.move]}>
      {(me) => <Purchase me={me} />}
    </CounterLayout>
  );
}

interface Line {
  item: SearchItem;
  quantity: string;
  unitCost: string;
  location: LocationChoice;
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

/**
 * Lo que falta para registrar, a la vista junto al botón. Solo guía: no bloquea (la API valida y
 * responde con su mensaje), así que no cambia qué compras se aceptan.
 */
export function purchaseMissing(
  lines: readonly { item: { name: string }; quantity: string; unitCost: string }[],
  extras: readonly { amount: string }[],
): string[] {
  if (lines.length === 0) return [PURCHASE.missingLines];
  return [
    ...lines.flatMap((l) => {
      if (l.quantity.trim() === '' || l.unitCost.trim() === '') {
        return [PURCHASE.missingLine(l.item.name)];
      }
      // Costo 0: la regla común del 2026-12-03 (PLAN.md §1), la misma que aplica la API.
      return /^[0.,\s]+$/.test(l.unitCost) ? [RULES.costNotPositive(l.item.name)] : [];
    }),
    ...extras.flatMap((e, i) => (e.amount.trim() === '' ? [PURCHASE.missingExtra(i + 1)] : [])),
  ];
}

interface NamedWarning extends MarginWarning {
  name: string;
}
/** null: no corresponde (sin margen.ver); 'failed': no se pudo revisar. */
type MarginCheck = NamedWarning[] | 'loading' | 'failed' | null;

type Result = {
  realCosts: { name: string; cost: string }[] | null;
  margins: MarginCheck;
} | null;

const percent = (rate: string) => `${rateToPercent(rate).replace('.', ',')} %`;

function MarginList({ title, warnings }: { title: string; warnings: NamedWarning[] }) {
  return (
    <Notice>
      <p>{title}</p>
      <ul>
        {warnings.map((w) => (
          <li key={w.productId}>
            {PURCHASE.margin.line(
              w.name,
              formatPrice(w.price),
              percent(w.margin),
              PURCHASE.margin.level[w.level],
              percent(w.minMargin),
            )}
          </li>
        ))}
      </ul>
      <p>{PURCHASE.margin.advice}</p>
    </Notice>
  );
}

/**
 * Ingreso de mercadería en la sucursal activa con flete, aduana u otros costos (CLAUDE.md §2.4).
 * El costo real se ve con producto.ver_costo o compra.registrar_costo (C-7): la vista previa usa las mismas funciones de
 * @sisrep/shared que la API, y el valor que vale es el que la API devuelve al registrar.
 */
function Purchase({ me }: { me: Me }) {
  const showCost = canSeePurchaseCost(me.permissions);
  const showMargin = me.permissions.includes('margen.ver');
  const [foreseen, setForeseen] = useState<MarginCheck>(null);
  // La vista previa que cuenta es la de la última vez que se abrió la confirmación.
  const check = useRef(0);
  const branch = me.branches.find((b) => b.id === me.activeBranchId);
  const [supplier, setSupplier] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<Result>(null);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const zones = useZones(me.activeBranchId ? [me.activeBranchId] : []);
  const branchZones = me.activeBranchId ? (zones[me.activeBranchId] ?? []) : [];

  // La coma sirve como separador decimal: lo que viaja a la API y a la vista previa va con punto.
  const costText = (text: string) => moneyInput(text) ?? text.trim();
  const amountText = (text: string) => cashAmount(text) ?? text.trim();
  const preview = showCost
    ? previewRealCosts(
        lines.map((l) => ({ quantity: l.quantity.trim(), unitCost: costText(l.unitCost) })),
        extras.map((e) => ({ amount: amountText(e.amount), allocation: e.allocation })),
      )
    : null;

  function add(item: SearchItem) {
    setResult(null);
    setLines((before) =>
      before.some((l) => l.item.id === item.id)
        ? before
        : [...before, { item, quantity: '1', unitCost: '', location: NO_LOCATION }],
    );
  }

  const update = (id: string, change: Partial<Line>) =>
    setLines((before) => before.map((l) => (l.item.id === id ? { ...l, ...change } : l)));

  const updateExtra = (key: number, change: Partial<Extra>) =>
    setExtras((before) => before.map((e) => (e.key === key ? { ...e, ...change } : e)));

  function purchaseInput(): PurchaseInput {
    const supplierName = supplier.trim();
    return {
      branchId: me.activeBranchId!,
      ...(supplierName !== '' && { supplierName }),
      items: lines.map((l) => ({
        productId: l.item.id,
        quantity: l.quantity.trim(),
        unitCost: costText(l.unitCost),
        ...(chosenLocation(l.location) !== '' && { location: chosenLocation(l.location) }),
      })),
      extraCosts: extras.map((e) => ({
        kind: e.kind,
        amount: amountText(e.amount),
        allocation: e.allocation,
      })),
    };
  }

  const named = (warnings: MarginWarning[]): NamedWarning[] => {
    const names = new Map(lines.map((l) => [l.item.id, l.item.name]));
    return warnings.map((w) => ({ ...w, name: names.get(w.productId) ?? w.productId }));
  };

  function ask() {
    if (lines.length === 0) {
      setNotice('Agrega al menos un repuesto.');
      return;
    }
    setNotice('');
    setConfirming(true);
    if (!showMargin) return;
    const asked = ++check.current;
    setForeseen('loading');
    previewPurchaseMargins(purchaseInput()).then(
      (r) => check.current === asked && setForeseen(named(r.marginWarnings)),
      () => check.current === asked && setForeseen('failed'),
    );
  }

  async function submit() {
    setConfirming(false);
    setSending(true);
    const input = purchaseInput();
    try {
      const saved = await createPurchase(input);
      const names = new Map(lines.map((l) => [l.item.id, l.item.name]));
      setResult({
        margins: !showMargin ? null : saved.marginWarnings ? named(saved.marginWarnings) : 'failed',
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
      <p>{PURCHASE.entersIn(branch?.name ?? 'la sucursal activa')}</p>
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
      {lines.length === 0 && <EmptyState title={EMPTY.purchase.title} hint={EMPTY.purchase.hint} />}
      {lines.length > 0 && (
        <table>
          <caption>Líneas de la compra</caption>
          <thead>
            <tr>
              <th scope="col">Repuesto</th>
              <th scope="col">Cantidad</th>
              <th scope="col">Costo unitario (Bs)</th>
              <th scope="col">{PURCHASE.locationColumn}</th>
              {showCost && <th scope="col">{PURCHASE.realCostColumn}</th>}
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
                  <LocationPicker
                    compact={{ className: styles.input }}
                    label={`Ubicación de ${l.item.name}`}
                    newCodeLabel={`Código de la ubicación nueva de ${l.item.name}`}
                    emptyLabel={PURCHASE.keepLocation}
                    zones={branchZones}
                    choice={l.location}
                    onChange={(location) => update(l.item.id, { location })}
                  />
                </td>
                {showCost && (
                  <td>
                    {preview ? (
                      formatBs(preview[index]!, 4)
                    ) : (
                      <span className={styles.muted}>{PURCHASE.fillLine}</span>
                    )}
                  </td>
                )}
                <td>
                  <RemoveButton
                    aria-label={`Quitar ${l.item.name}`}
                    onClick={() => setLines((before) => before.filter((x) => x !== l))}
                  />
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
            <RemoveButton
              className={styles.extraRemove}
              aria-label={`Quitar el costo adicional ${index + 1}`}
              onClick={() => setExtras((before) => before.filter((x) => x.key !== e.key))}
            />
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
      <MissingList intro={PURCHASE.missingIntro} items={purchaseMissing(lines, extras)} />
      <Notice tone="danger">{notice}</Notice>
      <div>
        <Button loading={sending} onClick={ask}>
          Registrar compra
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={PURCHASE.confirmTitle}
        confirmLabel={PURCHASE.confirmLabel}
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        <p>
          {PURCHASE.confirmBody(
            lines.length,
            lines.reduce((sum, l) => sum + (Number(l.quantity.trim()) || 0), 0),
            branch?.name ?? 'la sucursal activa',
          )}
        </p>
        {foreseen === 'loading' && <p>{PURCHASE.margin.checking}</p>}
        {foreseen === 'failed' && <p>{PURCHASE.margin.previewFailed}</p>}
        {Array.isArray(foreseen) && foreseen.length > 0 && (
          <MarginList title={PURCHASE.margin.wouldBeBelow} warnings={foreseen} />
        )}
      </ConfirmDialog>
      {result && (
        <div className={styles.result} role="status">
          <p>Compra registrada.</p>
          {result.margins === 'failed' && <Notice>{PURCHASE.margin.unchecked}</Notice>}
          {Array.isArray(result.margins) && result.margins.length > 0 && (
            <MarginList title={PURCHASE.margin.isBelow} warnings={result.margins} />
          )}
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
