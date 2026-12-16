import { useCallback, useEffect, useState } from 'react';
import { fetchCategoriesWithMargin, type CategoryWithMargin } from '../../api/admin';
import {
  type Attribute,
  ATTRIBUTE_TYPES,
  type AttributeType,
  createAttribute,
  deleteAttribute,
  fetchAttributes,
  updateAttribute,
} from '../../api/attributes';
import { ApiError } from '../../api/errors';
import { ATTRIBUTES } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Dialog } from '../../design/Dialog';
import { EmptyState } from '../../design/EmptyState';
import { Field } from '../../design/Field';
import { MissingList } from '../../design/MissingList';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { attributeMissing, parseOptions } from './attributes-rules';
import styles from './AttributesScreen.module.css';

export function AttributesScreen() {
  return <CounterLayout path="/atributos">{() => <Attributes />}</CounterLayout>;
}

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

type Editing =
  | { kind: 'new' }
  | { kind: 'edit'; attribute: Attribute }
  | { kind: 'remove'; attribute: Attribute }
  | null;

function Attributes() {
  const [rows, setRows] = useState<Attribute[] | null>(null);
  const [categories, setCategories] = useState<CategoryWithMargin[]>([]);
  const [notice, setNotice] = useState('');
  const [success, setSuccess] = useState('');
  const [editing, setEditing] = useState<Editing>(null);

  const load = useCallback(async () => {
    try {
      const [attributes, cats] = await Promise.all([
        fetchAttributes(),
        fetchCategoriesWithMargin(),
      ]);
      setRows(attributes);
      setCategories(cats);
      setNotice('');
    } catch {
      setNotice(ATTRIBUTES.loadFailed);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const done = (text: string) => {
    setEditing(null);
    setSuccess(text);
    void load();
  };

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <Button onClick={() => setEditing({ kind: 'new' })}>{ATTRIBUTES.newButton}</Button>
      </div>
      <p className={styles.muted}>{ATTRIBUTES.help}</p>
      <Notice tone="danger">{notice}</Notice>
      <Notice tone="success">{success}</Notice>
      {rows !== null && rows.length === 0 && (
        <EmptyState title={ATTRIBUTES.empty.title} hint={ATTRIBUTES.empty.hint} />
      )}
      {rows !== null && rows.length > 0 && (
        <table>
          <caption>{ATTRIBUTES.table}</caption>
          <thead>
            <tr>
              <th scope="col">{ATTRIBUTES.columns.label}</th>
              <th scope="col">{ATTRIBUTES.columns.type}</th>
              <th scope="col">{ATTRIBUTES.columns.rules}</th>
              <th scope="col">{ATTRIBUTES.columns.products}</th>
              <th scope="col">{ATTRIBUTES.columns.actions}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>
                  {a.label} <span className={styles.muted}>{a.key}</span>
                </td>
                <td>
                  {ATTRIBUTES.types[a.dataType]}
                  {a.options && <span className={styles.muted}>: {a.options.join(', ')}</span>}
                </td>
                <td>
                  {[
                    a.required ? ATTRIBUTES.required : null,
                    a.filterable ? ATTRIBUTES.filterable : null,
                    a.categoryIds.length === 0
                      ? ATTRIBUTES.allCategories
                      : ATTRIBUTES.onlyCategories(a.categoryIds.length),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </td>
                <td>{a.productCount}</td>
                <td>
                  <div className={styles.actions}>
                    <Button
                      variant="secondary"
                      aria-label={ATTRIBUTES.edit(a.label)}
                      onClick={() => setEditing({ kind: 'edit', attribute: a })}
                    >
                      Editar
                    </Button>
                    <Button
                      variant="secondary"
                      aria-label={ATTRIBUTES.remove(a.label)}
                      onClick={() => setEditing({ kind: 'remove', attribute: a })}
                    >
                      Quitar
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <FormDialog
        editing={editing?.kind === 'new' || editing?.kind === 'edit' ? editing : null}
        categories={categories}
        onClose={() => setEditing(null)}
        onSaved={() => done(ATTRIBUTES.saved)}
      />
      <RemoveDialog
        attribute={editing?.kind === 'remove' ? editing.attribute : null}
        onClose={() => setEditing(null)}
        onRemoved={() => done(ATTRIBUTES.removed)}
      />
    </div>
  );
}

function FormDialog(props: {
  editing: { kind: 'new' } | { kind: 'edit'; attribute: Attribute } | null;
  categories: CategoryWithMargin[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const current = props.editing?.kind === 'edit' ? props.editing.attribute : null;
  return (
    <Dialog
      open={props.editing !== null}
      onClose={props.onClose}
      title={current ? ATTRIBUTES.editTitle(current.label) : ATTRIBUTES.createTitle}
    >
      {/* La clave fuerza un formulario nuevo por atributo: el estado no se arrastra de uno a otro. */}
      {props.editing && (
        <Form
          key={current?.id ?? 'new'}
          attribute={current}
          categories={props.categories}
          onClose={props.onClose}
          onSaved={props.onSaved}
        />
      )}
    </Dialog>
  );
}

function Form(props: {
  attribute: Attribute | null;
  categories: CategoryWithMargin[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const a = props.attribute;
  const creating = a === null;
  const [key, setKey] = useState(a?.key ?? '');
  const [label, setLabel] = useState(a?.label ?? '');
  const [dataType, setDataType] = useState<AttributeType>(a?.dataType ?? 'TEXT');
  const [unit, setUnit] = useState(a?.unitLabel ?? '');
  const [optionsText, setOptionsText] = useState(a?.options?.join('\n') ?? '');
  const [required, setRequired] = useState(a?.required ?? false);
  const [filterable, setFilterable] = useState(a?.filterable ?? false);
  const [categoryIds, setCategoryIds] = useState<string[]>(a?.categoryIds ?? []);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const missing = attributeMissing({ creating, key, label, dataType, optionsText, reason });

  async function save() {
    if (missing.length > 0) return;
    setSending(true);
    setNotice('');
    const body = {
      label: label.trim(),
      unitLabel: unit.trim() === '' ? null : unit.trim(),
      options: dataType === 'LIST' ? parseOptions(optionsText) : null,
      required,
      filterable,
      categoryIds,
    };
    try {
      if (a) await updateAttribute(a.id, { ...body, reason: reason.trim() });
      else await createAttribute({ ...body, key, dataType });
      props.onSaved();
    } catch (e) {
      setNotice(message(e, ATTRIBUTES.saveFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      {creating && (
        <Field
          label={ATTRIBUTES.key}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoComplete="off"
        />
      )}
      <Field label={ATTRIBUTES.label} value={label} onChange={(e) => setLabel(e.target.value)} />
      <Select
        label={ATTRIBUTES.type}
        value={dataType}
        disabled={!creating}
        onChange={(e) => setDataType(e.target.value as AttributeType)}
      >
        {ATTRIBUTE_TYPES.map((t) => (
          <option key={t} value={t}>
            {ATTRIBUTES.types[t]}
          </option>
        ))}
      </Select>
      <Field label={ATTRIBUTES.unit} value={unit} onChange={(e) => setUnit(e.target.value)} />
      {dataType === 'LIST' && (
        <div>
          <label htmlFor="attribute-options">{ATTRIBUTES.options}</label>
          <textarea
            id="attribute-options"
            className={styles.textarea}
            value={optionsText}
            onChange={(e) => setOptionsText(e.target.value)}
          />
        </div>
      )}
      <label className={styles.check}>
        <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        {ATTRIBUTES.required}
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={filterable}
          onChange={(e) => setFilterable(e.target.checked)}
        />
        {ATTRIBUTES.filterable}
      </label>
      <fieldset className={styles.checks}>
        <legend>{ATTRIBUTES.categories}</legend>
        {props.categories.map((c) => (
          <label key={c.id} className={styles.check}>
            <input
              type="checkbox"
              checked={categoryIds.includes(c.id)}
              onChange={(e) =>
                setCategoryIds((list) =>
                  e.target.checked ? [...list, c.id] : list.filter((id) => id !== c.id),
                )
              }
            />
            {c.name}
          </label>
        ))}
      </fieldset>
      {!creating && (
        <Field
          label={ATTRIBUTES.reason}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <MissingList intro={ATTRIBUTES.missing} items={missing} />
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} disabled={missing.length > 0} onClick={() => void save()}>
          {ATTRIBUTES.save}
        </Button>
        <Button variant="secondary" onClick={props.onClose}>
          Cancelar
        </Button>
      </div>
    </>
  );
}

function RemoveDialog(props: {
  attribute: Attribute | null;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const a = props.attribute;
  const blocked = a !== null && a.productCount > 0;

  async function remove() {
    if (!a || reason.trim().length < 3) {
      setNotice(ATTRIBUTES.missingReason);
      return;
    }
    setSending(true);
    try {
      await deleteAttribute(a.id, reason.trim());
      setReason('');
      setNotice('');
      props.onRemoved();
    } catch (e) {
      setNotice(message(e, ATTRIBUTES.removeFailed));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog
      open={a !== null}
      onClose={props.onClose}
      title={a ? ATTRIBUTES.removeTitle(a.label) : ''}
    >
      {blocked ? (
        <Notice tone="danger">{ATTRIBUTES.removeBlocked(a.productCount)}</Notice>
      ) : (
        <>
          <p>{ATTRIBUTES.removeBody}</p>
          <Field
            label={ATTRIBUTES.reason}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Notice tone="danger">{notice}</Notice>
        </>
      )}
      <div className={styles.actions}>
        {!blocked && (
          <Button loading={sending} onClick={() => void remove()}>
            {ATTRIBUTES.removeConfirm}
          </Button>
        )}
        <Button variant="secondary" onClick={props.onClose}>
          {blocked ? 'Cerrar' : 'Cancelar'}
        </Button>
      </div>
    </Dialog>
  );
}
