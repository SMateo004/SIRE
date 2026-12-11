import { useCallback, useEffect, useState } from 'react';
import type { Me, SearchItem } from '../../api/counter';
import { ApiError } from '../../api/errors';
import {
  cancelTransfer,
  fetchTransfer,
  fetchTransfers,
  receiveTransfer,
  requestTransfer,
  resolveDifference,
  sendTransfer,
  DIFFERENCE_ACTIONS,
  type DifferenceAction,
  TRANSFER_STATUSES,
  type Transfer,
  type TransferFilters,
  type TransferRow,
  type TransferStatus,
} from '../../api/transfers';
import { EMPTY, TRANSFER } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { EmptyState } from '../../design/EmptyState';
import { Field } from '../../design/Field';
import { MissingList } from '../../design/MissingList';
import { Notice } from '../../design/Notice';
import { RemoveButton } from '../../design/RemoveButton';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { ProductPicker } from '../counter/ProductPicker';
import {
  chosenLocation,
  type LocationChoice,
  LocationPicker,
  NEW_LOCATION,
  NO_LOCATION,
  useZones,
} from '../product/LocationPicker';
import {
  formatWhen,
  receiveProblems,
  requestMissing,
  resolveProblems,
  sendQuantityError,
} from './transfer-rules';
import styles from './TransfersScreen.module.css';

export function TransfersScreen() {
  return <CounterLayout path="/transferencias">{(me) => <Transfers me={me} />}</CounterLayout>;
}

type View = { kind: 'list' } | { kind: 'new' } | { kind: 'detail'; id: string };

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

function Transfers({ me }: { me: Me }) {
  const [view, setView] = useState<View>({ kind: 'list' });
  if (view.kind === 'new') {
    return (
      <NewTransfer
        me={me}
        onBack={() => setView({ kind: 'list' })}
        onCreated={(id) => setView({ kind: 'detail', id })}
      />
    );
  }
  if (view.kind === 'detail') {
    return <Detail id={view.id} onBack={() => setView({ kind: 'list' })} />;
  }
  return (
    <List
      me={me}
      onNew={() => setView({ kind: 'new' })}
      onOpen={(id) => setView({ kind: 'detail', id })}
    />
  );
}

// --- Lista ----------------------------------------------------------------------------------

function List({ me, onNew, onOpen }: { me: Me; onNew: () => void; onOpen: (id: string) => void }) {
  const [filters, setFilters] = useState<TransferFilters>({});
  const [rows, setRows] = useState<TransferRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const canRequest = me.permissions.includes('transferencia.solicitar');
  const filtered = Boolean(
    filters.status || filters.branchId || filters.direction || filters.pendingDifference,
  );

  const load = useCallback(async () => {
    setNotice('');
    try {
      const page = await fetchTransfers(filters);
      setRows(page.items);
      setNext(page.nextBefore);
    } catch {
      setRows([]);
      setNotice(TRANSFER.loadFailed);
    }
  }, [filters]);

  useEffect(() => {
    void load();
  }, [load]);

  async function more() {
    if (next === null) return;
    try {
      const page = await fetchTransfers(filters, next);
      setRows((before) => [...(before ?? []), ...page.items]);
      setNext(page.nextBefore);
    } catch {
      setNotice(TRANSFER.loadFailed);
    }
  }

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <h2 className={styles.heading}>{TRANSFER.title}</h2>
        {canRequest && <Button onClick={onNew}>{TRANSFER.newButton}</Button>}
      </div>
      <div className={styles.filters}>
        <Select
          label={TRANSFER.filters.status}
          value={filters.status ?? ''}
          onChange={(e) =>
            setFilters({ ...filters, status: e.target.value as TransferStatus | '' })
          }
        >
          <option value="">{TRANSFER.filters.allStatuses}</option>
          {TRANSFER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {TRANSFER.status[s]}
            </option>
          ))}
        </Select>
        <Select
          label={TRANSFER.filters.branch}
          value={filters.branchId ?? ''}
          onChange={(e) => setFilters({ ...filters, branchId: e.target.value })}
        >
          <option value="">{TRANSFER.filters.allBranches}</option>
          {me.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select
          label={TRANSFER.filters.direction}
          value={filters.direction ?? ''}
          disabled={!filters.branchId}
          onChange={(e) =>
            setFilters({ ...filters, direction: e.target.value as 'in' | 'out' | '' })
          }
        >
          <option value="">{TRANSFER.filters.anyDirection}</option>
          <option value="in">{TRANSFER.filters.incoming}</option>
          <option value="out">{TRANSFER.filters.outgoing}</option>
        </Select>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={filters.pendingDifference ?? false}
            onChange={(e) => setFilters({ ...filters, pendingDifference: e.target.checked })}
          />
          {TRANSFER.filters.pendingOnly}
        </label>
      </div>
      <Notice tone="danger">{notice}</Notice>
      {rows !== null && rows.length === 0 && notice === '' && (
        <EmptyState
          title={filtered ? EMPTY.transfersFiltered.title : EMPTY.transfers.title}
          hint={filtered ? EMPTY.transfersFiltered.hint : EMPTY.transfers.hint}
        />
      )}
      {rows !== null && rows.length > 0 && (
        <table>
          <caption>{TRANSFER.title}</caption>
          <thead>
            <tr>
              <th scope="col">{TRANSFER.columns.number}</th>
              <th scope="col">{TRANSFER.columns.route}</th>
              <th scope="col">{TRANSFER.columns.status}</th>
              <th scope="col">{TRANSFER.columns.date}</th>
              <th scope="col">{TRANSFER.columns.lines}</th>
              <th scope="col">
                <span className={styles.hidden}>{TRANSFER.columns.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{TRANSFER.number(row.number)}</td>
                <td>{TRANSFER.route(row.originBranchName, row.destinationBranchName)}</td>
                <td>{TRANSFER.status[row.status]}</td>
                <td>{formatWhen(row.requestedAt)}</td>
                <td>{row.itemCount}</td>
                <td>
                  <Button variant="secondary" onClick={() => onOpen(row.id)}>
                    {TRANSFER.open}
                    <span className={styles.hidden}> {TRANSFER.number(row.number)}</span>
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== null && (
        <Button variant="secondary" onClick={() => void more()}>
          {TRANSFER.more}
        </Button>
      )}
    </div>
  );
}

// --- Solicitar ------------------------------------------------------------------------------

interface RequestLine {
  item: SearchItem;
  quantity: string;
}

function NewTransfer({
  me,
  onBack,
  onCreated,
}: {
  me: Me;
  onBack: () => void;
  onCreated: (id: string) => void;
}) {
  const destination = me.branches.find((b) => b.id === me.activeBranchId);
  const canRequest = me.permissions.includes('transferencia.solicitar');
  const [origin, setOrigin] = useState('');
  const [lines, setLines] = useState<RequestLine[]>([]);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  const missing = requestMissing(
    origin,
    lines.map((l) => ({ name: l.item.name, quantity: l.quantity })),
  );
  const units = lines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  const originName = me.branches.find((b) => b.id === origin)?.name ?? '';

  function add(item: SearchItem) {
    setLines((before) =>
      before.some((l) => l.item.id === item.id) ? before : [...before, { item, quantity: '1' }],
    );
  }

  async function submit() {
    if (!destination) return;
    setConfirming(false);
    setSending(true);
    setNotice('');
    try {
      const created = await requestTransfer({
        originBranchId: origin,
        destinationBranchId: destination.id,
        ...(note.trim() !== '' && { note: note.trim() }),
        items: lines.map((l) => ({ productId: l.item.id, quantity: l.quantity.trim() })),
      });
      onCreated(created.id);
    } catch (error) {
      setNotice(message(error, TRANSFER.requestFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <h2 className={styles.heading}>{TRANSFER.requestTitle}</h2>
        <Button variant="secondary" onClick={onBack}>
          {TRANSFER.back}
        </Button>
      </div>
      {!destination && <Notice>{TRANSFER.noActiveBranch}</Notice>}
      {destination && !canRequest && <Notice>{TRANSFER.noPermissionToRequest}</Notice>}
      {destination && canRequest && (
        <>
          <p>{TRANSFER.requestFor(destination.name)}</p>
          <Select
            label={TRANSFER.origin}
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
          >
            <option value="">{TRANSFER.chooseOrigin}</option>
            {me.branches
              .filter((b) => b.id !== destination.id)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
          </Select>
          <ProductPicker label={TRANSFER.pickPart} onPick={add} onlySellable={false} />
          {lines.length === 0 && (
            <EmptyState title={EMPTY.transferLines.title} hint={EMPTY.transferLines.hint} />
          )}
          {lines.length > 0 && (
            <table>
              <caption>{TRANSFER.pickPart}</caption>
              <thead>
                <tr>
                  <th scope="col">{TRANSFER.line.name}</th>
                  <th scope="col">{TRANSFER.line.requested}</th>
                  <th scope="col">
                    <span className={styles.hidden}>{TRANSFER.columns.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.item.id}>
                    <td>
                      {l.item.name}
                      <span className={styles.sku}>{l.item.sku}</span>
                    </td>
                    <td>
                      <input
                        className={styles.input}
                        inputMode="numeric"
                        aria-label={TRANSFER.quantityOf(l.item.name)}
                        value={l.quantity}
                        onChange={(e) =>
                          setLines((before) =>
                            before.map((x) =>
                              x.item.id === l.item.id ? { ...x, quantity: e.target.value } : x,
                            ),
                          )
                        }
                      />
                    </td>
                    <td>
                      <RemoveButton
                        aria-label={`Quitar ${l.item.name}`}
                        onClick={() =>
                          setLines((before) => before.filter((x) => x.item.id !== l.item.id))
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Field
            label={TRANSFER.note}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          <Notice tone="danger">{notice}</Notice>
          <MissingList intro={TRANSFER.missingIntro} items={missing} />
          <div className={styles.actions}>
            <Button
              disabled={missing.length > 0}
              loading={sending}
              onClick={() => setConfirming(true)}
            >
              {TRANSFER.newButton}
            </Button>
          </div>
          <ConfirmDialog
            open={confirming}
            title={TRANSFER.confirmRequestTitle}
            confirmLabel={TRANSFER.confirmRequestLabel}
            sending={sending}
            onConfirm={() => void submit()}
            onCancel={() => setConfirming(false)}
          >
            {TRANSFER.confirmRequestBody(units, lines.length, originName, destination.name)}
          </ConfirmDialog>
        </>
      )}
    </div>
  );
}

// --- Detalle y acciones ---------------------------------------------------------------------

function Detail({ id, onBack }: { id: string; onBack: () => void }) {
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setTransfer(await fetchTransfer(id));
    } catch (error) {
      setNotice(message(error, TRANSFER.loadOneFailed));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!transfer) {
    return (
      <div className={styles.screen}>
        <Notice tone="danger">{notice}</Notice>
        <Button variant="secondary" onClick={onBack}>
          {TRANSFER.back}
        </Button>
      </div>
    );
  }

  const showCost = transfer.items.some((i) => i.unitCost !== undefined);
  const pending = transfer.items.filter(
    (i) => i.pendingDifference !== null && i.pendingDifference !== '0',
  );
  const resolutions = transfer.items.flatMap((i) =>
    i.resolutions.map((r) => ({ ...r, name: i.name })),
  );

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <h2 className={styles.heading}>
          {TRANSFER.number(transfer.number)} · {TRANSFER.status[transfer.status]}
        </h2>
        <Button variant="secondary" onClick={onBack}>
          {TRANSFER.back}
        </Button>
      </div>
      <p>{TRANSFER.route(transfer.originBranchName, transfer.destinationBranchName)}</p>
      <ul className={styles.history} aria-label="Historial">
        <li>
          {TRANSFER.history.requested(transfer.requestedByName, formatWhen(transfer.requestedAt))}
        </li>
        {transfer.sentAt && transfer.sentByName && (
          <li>{TRANSFER.history.sent(transfer.sentByName, formatWhen(transfer.sentAt))}</li>
        )}
        {transfer.receivedAt && transfer.receivedByName && (
          <li>
            {TRANSFER.history.received(transfer.receivedByName, formatWhen(transfer.receivedAt))}
          </li>
        )}
        {transfer.cancelledAt && transfer.cancelledByName && (
          <li>
            {TRANSFER.history.cancelled(
              transfer.cancelledByName,
              formatWhen(transfer.cancelledAt),
              transfer.cancelReason ?? '',
            )}
          </li>
        )}
      </ul>
      {transfer.note && <p className={styles.muted}>{transfer.note}</p>}
      {transfer.status === 'SENT' && <Notice>{TRANSFER.inTransit}</Notice>}
      {pending.map((line) => (
        <Notice key={line.id}>
          {TRANSFER.pendingDifference(
            line.pendingDifference ?? '0',
            line.name,
            transfer.destinationBranchName,
            line.differenceReason ?? '',
          )}
        </Notice>
      ))}
      <table>
        <caption>{TRANSFER.number(transfer.number)}</caption>
        <thead>
          <tr>
            <th scope="col">{TRANSFER.line.name}</th>
            <th scope="col">{TRANSFER.line.requested}</th>
            <th scope="col">{TRANSFER.line.sent}</th>
            <th scope="col">{TRANSFER.line.received}</th>
            <th scope="col">{TRANSFER.line.difference}</th>
            <th scope="col">{TRANSFER.line.location}</th>
            {showCost && <th scope="col">{TRANSFER.line.unitCost}</th>}
            {showCost && <th scope="col">{TRANSFER.line.lineCost}</th>}
          </tr>
        </thead>
        <tbody>
          {transfer.items.map((line) => (
            <tr key={line.id}>
              <td>
                {line.name}
                <span className={styles.sku}>{line.sku}</span>
              </td>
              <td>{line.quantityRequested}</td>
              <td>{line.quantitySent ?? '—'}</td>
              <td>{line.quantityReceived ?? '—'}</td>
              <td>{line.difference ?? '—'}</td>
              <td>{line.destinationLocation ?? '—'}</td>
              {showCost && <td>{line.unitCost ?? '—'}</td>}
              {showCost && <td>{line.lineCost ?? '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {showCost && transfer.totalCost && <p>{TRANSFER.totalCost(transfer.totalCost)}</p>}
      {resolutions.length > 0 && (
        <section aria-label={TRANSFER.resolutionsTitle}>
          <h3 className={styles.heading}>{TRANSFER.resolutionsTitle}</h3>
          <ul className={styles.history}>
            {resolutions.map((r) => (
              <li key={r.id}>
                {TRANSFER.resolutionRow(
                  TRANSFER.resolveActions[r.action],
                  `${r.quantity} de ${r.name}`,
                  r.byName,
                  formatWhen(r.at),
                  r.reason,
                )}
                {r.lossValue != null && ` ${TRANSFER.resolutionLoss(r.lossValue)}`}
              </li>
            ))}
          </ul>
          {transfer.hasPendingDifference === false && transfer.status === 'PARTIALLY_RECEIVED' && (
            <Notice tone="success">{TRANSFER.differenceResolved}</Notice>
          )}
        </section>
      )}
      {transfer.can.resolve && <ResolveForm transfer={transfer} onDone={setTransfer} />}
      {transfer.can.send && <SendForm transfer={transfer} onDone={setTransfer} />}
      {transfer.can.receive && <ReceiveForm transfer={transfer} onDone={setTransfer} />}
      {transfer.can.cancel && <CancelForm transfer={transfer} onDone={setTransfer} />}
    </div>
  );
}

type FormProps = { transfer: Transfer; onDone: (transfer: Transfer) => void };

function SendForm({ transfer, onDone }: FormProps) {
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(transfer.items.map((i) => [i.id, i.quantityRequested])),
  );
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  const problems = transfer.items.flatMap((i) => {
    const error = sendQuantityError(i.name, quantities[i.id] ?? '', i.quantityRequested);
    return error ? [error] : [];
  });
  const units = transfer.items.reduce((sum, i) => sum + (Number(quantities[i.id]) || 0), 0);

  async function submit() {
    setConfirming(false);
    setSending(true);
    setNotice('');
    try {
      onDone(
        await sendTransfer(
          transfer.id,
          transfer.items.map((i) => ({ itemId: i.id, quantity: (quantities[i.id] ?? '').trim() })),
        ),
      );
    } catch (error) {
      setNotice(message(error, TRANSFER.sendFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={styles.panel} aria-label={TRANSFER.sendTitle}>
      <h3 className={styles.heading}>{TRANSFER.sendTitle}</h3>
      <p>{TRANSFER.sendHelp}</p>
      {transfer.items.map((i) => (
        <Field
          key={i.id}
          label={TRANSFER.sendQuantity(i.name)}
          inputMode="numeric"
          value={quantities[i.id] ?? ''}
          onChange={(e) => setQuantities((before) => ({ ...before, [i.id]: e.target.value }))}
        />
      ))}
      <Notice tone="danger">{notice}</Notice>
      <MissingList intro={TRANSFER.missingIntro.replace('solicitar', 'enviar')} items={problems} />
      <div className={styles.actions}>
        <Button
          disabled={problems.length > 0}
          loading={sending}
          onClick={() => setConfirming(true)}
        >
          {TRANSFER.sendButton}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={TRANSFER.confirmSendTitle(transfer.number)}
        confirmLabel={TRANSFER.confirmSendLabel}
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        {TRANSFER.confirmSendBody(units, transfer.originBranchName, transfer.destinationBranchName)}
      </ConfirmDialog>
    </section>
  );
}

interface ReceiveState {
  quantity: string;
  reason: string;
  location: LocationChoice;
}

function ReceiveForm({ transfer, onDone }: FormProps) {
  const zones = useZones([transfer.destinationBranchId]);
  const branchZones = zones[transfer.destinationBranchId] ?? [];
  const [state, setState] = useState<Record<string, ReceiveState>>(() =>
    Object.fromEntries(
      transfer.items.map((i) => [
        i.id,
        { quantity: i.quantitySent ?? '0', reason: '', location: NO_LOCATION },
      ]),
    ),
  );
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  const change = (id: string, patch: Partial<ReceiveState>) =>
    setState((before) => ({ ...before, [id]: { ...before[id]!, ...patch } }));
  const problems = receiveProblems(
    transfer.items.map((i) => ({
      name: i.name,
      sent: i.quantitySent ?? '0',
      quantity: state[i.id]?.quantity ?? '',
      reason: state[i.id]?.reason ?? '',
    })),
  );
  const units = transfer.items.reduce((sum, i) => sum + (Number(state[i.id]?.quantity) || 0), 0);
  const sentUnits = transfer.items.reduce((sum, i) => sum + Number(i.quantitySent ?? 0), 0);

  async function submit() {
    setConfirming(false);
    setSending(true);
    setNotice('');
    try {
      onDone(
        await receiveTransfer(
          transfer.id,
          transfer.items.map((i) => {
            const s = state[i.id]!;
            const location = chosenLocation(s.location);
            const short = Number(s.quantity) < Number(i.quantitySent ?? 0);
            return {
              itemId: i.id,
              quantity: s.quantity.trim(),
              ...(location !== '' && {
                location,
                newLocation: s.location.zone === NEW_LOCATION,
              }),
              ...(short && { differenceReason: s.reason.trim() }),
            };
          }),
        ),
      );
    } catch (error) {
      setNotice(message(error, TRANSFER.receiveFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={styles.panel} aria-label={TRANSFER.receiveTitle}>
      <h3 className={styles.heading}>{TRANSFER.receiveTitle}</h3>
      <p>{TRANSFER.receiveHelp}</p>
      {transfer.items.map((i) => {
        const s = state[i.id]!;
        const short = Number(s.quantity) < Number(i.quantitySent ?? 0);
        return (
          <div key={i.id} className={styles.panel}>
            <strong>
              {i.name} · enviado {i.quantitySent}
            </strong>
            <Field
              label={TRANSFER.receiveQuantity(i.name)}
              inputMode="numeric"
              value={s.quantity}
              onChange={(e) => change(i.id, { quantity: e.target.value })}
            />
            <LocationPicker
              label={TRANSFER.receiveLocation(i.name)}
              zones={branchZones}
              choice={s.location}
              emptyLabel={TRANSFER.keepLocation}
              newCodeLabel={`Código de la ubicación nueva de ${i.name}`}
              onChange={(location) => change(i.id, { location })}
            />
            {short && (
              <Field
                label={TRANSFER.differenceReason(i.name)}
                value={s.reason}
                maxLength={500}
                onChange={(e) => change(i.id, { reason: e.target.value })}
              />
            )}
          </div>
        );
      })}
      <Notice tone="danger">{notice}</Notice>
      <MissingList intro="Para recibir falta corregir:" items={problems} />
      <div className={styles.actions}>
        <Button
          disabled={problems.length > 0}
          loading={sending}
          onClick={() => setConfirming(true)}
        >
          {TRANSFER.receiveButton}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={TRANSFER.confirmReceiveTitle(transfer.number)}
        confirmLabel={TRANSFER.confirmReceiveLabel}
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        {TRANSFER.confirmReceiveBody(units, sentUnits - units, transfer.destinationBranchName)}
      </ConfirmDialog>
    </section>
  );
}

function CancelForm({ transfer, onDone }: FormProps) {
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  function ask() {
    if (reason.trim().length < 3) {
      setNotice(TRANSFER.cancelNeedsReason);
      return;
    }
    setNotice('');
    setConfirming(true);
  }

  async function submit() {
    setConfirming(false);
    setSending(true);
    try {
      onDone(await cancelTransfer(transfer.id, reason.trim()));
    } catch (error) {
      setNotice(message(error, TRANSFER.cancelFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={styles.panel} aria-label={TRANSFER.cancelTitle}>
      <h3 className={styles.heading}>{TRANSFER.cancelTitle}</h3>
      <Field
        label={TRANSFER.cancelReason}
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
      />
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button variant="secondary" loading={sending} onClick={ask}>
          {TRANSFER.cancelButton}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={TRANSFER.confirmCancelTitle(transfer.number)}
        confirmLabel={TRANSFER.confirmCancelLabel}
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        {TRANSFER.confirmCancelBody}
      </ConfirmDialog>
    </section>
  );
}

function ResolveForm({ transfer, onDone }: FormProps) {
  const open = transfer.items.filter(
    (i) => i.pendingDifference !== null && i.pendingDifference !== '0',
  );
  const allowed = DIFFERENCE_ACTIONS.filter(
    (a) =>
      a === 'CLAIM' ||
      (a === 'REPLENISH' && transfer.can.replenish) ||
      (a === 'WRITE_OFF' && transfer.can.writeOff),
  );
  const [itemId, setItemId] = useState(open[0]?.id ?? '');
  const [action, setAction] = useState<DifferenceAction>(allowed[0] ?? 'CLAIM');
  const [quantity, setQuantity] = useState(open[0]?.pendingDifference ?? '');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const line = open.find((i) => i.id === itemId) ?? open[0];
  if (!line) return null;
  const problems = resolveProblems(quantity, line.pendingDifference ?? '0', reason);

  function pick(id: string) {
    setItemId(id);
    setQuantity(open.find((i) => i.id === id)?.pendingDifference ?? '');
  }

  async function submit() {
    setConfirming(false);
    setSending(true);
    try {
      onDone(
        await resolveDifference(transfer.id, {
          itemId: line!.id,
          action,
          quantity: quantity.trim(),
          reason: reason.trim(),
        }),
      );
      setReason('');
      setNotice('');
    } catch (error) {
      setNotice(message(error, TRANSFER.resolveFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={styles.panel} aria-label={TRANSFER.resolveTitle}>
      <h3 className={styles.heading}>{TRANSFER.resolveTitle}</h3>
      <p className={styles.muted}>{TRANSFER.resolveHelp}</p>
      <Select label={TRANSFER.resolveLine} value={line.id} onChange={(e) => pick(e.target.value)}>
        {open.map((i) => (
          <option key={i.id} value={i.id}>
            {TRANSFER.resolveLineOption(i.name, i.pendingDifference ?? '0')}
          </option>
        ))}
      </Select>
      <Select
        label={TRANSFER.resolveAction}
        value={action}
        onChange={(e) => setAction(e.target.value as DifferenceAction)}
      >
        {allowed.map((a) => (
          <option key={a} value={a}>
            {TRANSFER.resolveActions[a]}
          </option>
        ))}
      </Select>
      <Field
        label={TRANSFER.resolveQuantity}
        inputMode="numeric"
        value={quantity}
        onChange={(e) => setQuantity(e.target.value)}
      />
      <Field
        label={TRANSFER.resolveReason}
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
      />
      <Notice tone="danger">{notice}</Notice>
      <MissingList intro="Para registrar falta corregir:" items={problems} />
      <div className={styles.actions}>
        <Button
          disabled={problems.length > 0}
          loading={sending}
          onClick={() => setConfirming(true)}
        >
          {TRANSFER.resolveButton}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={TRANSFER.confirmResolveTitle(transfer.number)}
        confirmLabel={TRANSFER.confirmResolveLabel}
        sending={sending}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        {TRANSFER.confirmResolveBody(TRANSFER.resolveActions[action], quantity.trim(), line.name)}
      </ConfirmDialog>
    </section>
  );
}
