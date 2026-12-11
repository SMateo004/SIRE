import { REASON_MIN_LENGTH } from '@sisrep/shared';
import { RemoveButton } from '../../design/RemoveButton';
import { PRODUCT } from '../../copy/glossary';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type KeyboardEvent, useEffect, useState } from 'react';
import {
  type CodeType,
  fetchBrands,
  fetchCategories,
  fetchProduct,
  fetchZones,
  type Me,
  type Product,
  relocateProduct,
  updateProduct,
  type Zone,
} from '../../api/counter';
import { percentToRate, rateToPercent } from '../../counter/rules';
import { ConfirmDialog } from '../../design/ConfirmDialog';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { describeError } from './describe-error';
import { chosenLocation, type LocationChoice, LocationPicker, NO_LOCATION } from './LocationPicker';
import {
  GUIDED_PERMISSIONS,
  GuidedCreate,
  type GuidedResult,
  price as formatPrice,
} from './GuidedCreate';
import { PriceForm } from './PriceForm';
import { AttributeFields, useAttributeDefinitions } from './AttributeFields';
import {
  type AttributeValues,
  attributeChanges,
  buildAttributes,
  toFormValues,
} from './attribute-rules';
import { ProductPicker } from '../counter/ProductPicker';
import { formatCreated } from '../../counter/format';
import styles from './ProductScreen.module.css';

export function ProductScreen() {
  return <CounterLayout path="/productos">{(me) => <Products me={me} />}</CounterLayout>;
}

const CODE_LABELS: Record<CodeType, string> = {
  OEM: 'OEM (original)',
  SUPPLIER: 'Del proveedor',
  EAN: 'EAN (código de barras)',
  OTHER: 'Otro',
};

function Products({ me }: { me: Me }) {
  const { id }: { id?: string } = useSearch({ strict: false });
  const navigate = useNavigate();
  const canCreate = me.permissions.includes('producto.crear');
  const canEdit = me.permissions.includes('producto.editar');
  const lacking = GUIDED_PERMISSIONS.filter((p) => !me.permissions.includes(p));
  // Lo guarda el padre: el formulario se vuelve a montar al pasar de alta a edición.
  const [created, setCreated] = useState('');

  return (
    <div className={styles.screen}>
      {canEdit && (
        <ProductPicker
          label="Buscar un producto para editar"
          onlySellable={false}
          suggest
          onPick={(item) => void navigate({ to: '/productos', search: { id: item.id } })}
        />
      )}
      <Notice tone="success">{id ? created : ''}</Notice>
      {id ? (
        <>
          <ProductForm key={id} me={me} id={id} />
          {me.permissions.includes('precio.editar') && (
            <PriceForm
              key={`precio-${id}`}
              productId={id}
              canSeeMargin={me.permissions.includes('margen.ver')}
            />
          )}
        </>
      ) : canCreate && lacking.length === 0 ? (
        <GuidedCreate
          key="nuevo"
          me={me}
          onCreated={(result) => {
            setCreated(createdSummary(result, me));
            void navigate({ to: '/productos', search: { id: result.product.id } });
          }}
        />
      ) : canCreate ? (
        <Notice tone="warning">
          {`Dar de alta un producto pide además: ${lacking.join(', ')}. Lo asigna el administrador.`}
        </Notice>
      ) : null}
    </div>
  );
}

function createdSummary(result: GuidedResult, me: Me): string {
  const { product } = result;
  const branch = me.branches.find((b) => b.id === result.branchId)?.name ?? 'la sucursal';
  const place = product.locations.find((l) => l.branchId === result.branchId)?.location;
  return [
    `Producto creado: ${product.sku}.`,
    `Se puede vender a ${formatPrice(result.price)}.`,
    `Stock inicial: ${result.quantity} en ${branch}${place ? ` (${place})` : ''}.`,
  ].join(' ');
}

interface NewCode {
  key: number;
  type: CodeType;
  code: string;
}

type Message = { tone: 'success' | 'danger'; text: string } | null;

/**
 * Edición (el alta es GuidedCreate). Viaja solo lo que cambió, con agregar y quitar códigos. La
 * ubicación ya asignada no se cambia aquí: es una reubicación con motivo (stock.reubicar, D-07).
 */
function ProductForm(props: { me: Me; id: string }) {
  const { me, id } = props;
  const canMargin =
    me.permissions.includes('precio.editar') && me.permissions.includes('margen.ver');
  const [zones, setZones] = useState<Record<string, Zone[]>>({});
  const [brands, setBrands] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [original, setOriginal] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [brandId, setBrandId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'DISCONTINUED'>('ACTIVE');
  const attributeDefs = useAttributeDefinitions();
  const [attributeValues, setAttributeValues] = useState<AttributeValues>({});
  const [attributeErrors, setAttributeErrors] = useState<Record<string, string>>({});
  const [margin, setMargin] = useState('');
  const [marginError, setMarginError] = useState('');
  const [removed, setRemoved] = useState<{ type: string; code: string }[]>([]);
  const [newCodes, setNewCodes] = useState<NewCode[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [locations, setLocations] = useState<Record<string, LocationChoice>>({});
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [sending, setSending] = useState(false);
  const [confirmingDiscontinue, setConfirmingDiscontinue] = useState(false);

  useEffect(() => {
    let mounted = true;
    void Promise.all([fetchBrands(), fetchCategories()]).then(
      ([b, c]) => {
        if (!mounted) return;
        setBrands(b);
        setCategories(c);
      },
      () =>
        mounted &&
        setMessage({ tone: 'danger', text: 'No se pudieron cargar marcas y categorías.' }),
    );
    {
      fetchProduct(id).then(
        (p) => {
          if (!mounted) return;
          setOriginal(p);
          setName(p.name);
          setBrandId(p.brandId ?? '');
          setCategoryId(p.categoryId ?? '');
          setStatus(p.status);
          setAttributeValues(toFormValues(p.attributes));
          setMargin(p.minMargin ? rateToPercent(p.minMargin) : '');
        },
        (error: unknown) =>
          mounted &&
          setMessage({
            tone: 'danger',
            text: describeError(error, 'No se pudo cargar el producto.'),
          }),
      );
    }
    return () => {
      mounted = false;
    };
  }, [id]);

  // Zonas de cada sucursal para elegir la ubicación; si no cargan, igual se puede escribir una.
  useEffect(() => {
    let mounted = true;
    for (const b of me.branches) {
      fetchZones(b.id).then(
        ({ items }) => mounted && setZones((before) => ({ ...before, [b.id]: items })),
        () => undefined,
      );
    }
    return () => {
      mounted = false;
    };
  }, [me.branches]);

  const assigned = new Map(original?.locations.map((l) => [l.branchId, l.location]) ?? []);
  const codes = (original?.codes ?? []).filter(
    (c) => !removed.some((r) => r.type === c.type && r.code === c.code),
  );

  function buildBody(): Record<string, unknown> | null {
    let minMargin: string | null | undefined;
    if (canMargin) {
      const text = margin.trim();
      const rate = text === '' ? null : percentToRate(text);
      if (text !== '' && rate === null) {
        setMarginError('Margen entre 0 y 99,99 %, con hasta 2 decimales.');
        return null;
      }
      minMargin = rate;
    }
    setMarginError('');
    const added = newCodes
      .filter((c) => c.code.trim() !== '')
      .map((c) => ({ type: c.type, code: c.code.trim() }));
    const newLocations = me.branches
      .filter((b) => !assigned.has(b.id) && chosenLocation(locations[b.id] ?? NO_LOCATION) !== '')
      .map((b) => ({ branchId: b.id, location: chosenLocation(locations[b.id]!) }));
    const body: Record<string, unknown> = {};

    if (!original) return null;
    if (name.trim() !== original.name) body['name'] = name.trim();
    if ((brandId || null) !== original.brandId) body['brandId'] = brandId || null;
    if ((categoryId || null) !== original.categoryId) body['categoryId'] = categoryId || null;
    if (status !== original.status) body['status'] = status;
    const typed = buildAttributes(attributeDefs, categoryId, attributeValues);
    setAttributeErrors(typed.errors);
    if (Object.keys(typed.errors).length > 0) return null;
    const changes = attributeChanges(
      attributeDefs,
      categoryId,
      original.attributes,
      attributeValues,
    );
    if (Object.keys(changes).length > 0) body['attributes'] = changes;
    if (added.length > 0) body['addCodes'] = added;
    if (removed.length > 0) body['removeCodes'] = removed;
    if (newLocations.length > 0) body['locations'] = newLocations;
    if (canMargin && minMargin !== (original.minMargin ?? null)) body['minMargin'] = minMargin;
    if (Object.keys(body).length > 0 && reason.trim() !== '') body['reason'] = reason.trim();
    return body;
  }

  async function submit(confirmed = false) {
    setMessage(null);
    if (name.trim() === '') {
      setMessage({ tone: 'danger', text: 'El nombre es obligatorio.' });
      return;
    }
    const body = buildBody();
    if (body === null || !original) return;
    if (Object.keys(body).length === 0) {
      setMessage({ tone: 'danger', text: 'No hay cambios para guardar.' });
      return;
    }
    // Descontinuar saca el producto de la venta: se confirma (auditoría de flujos admin).
    if (body['status'] === 'DISCONTINUED' && !confirmed) {
      setConfirmingDiscontinue(true);
      return;
    }
    setConfirmingDiscontinue(false);
    setSending(true);
    try {
      const saved = await updateProduct(original.id, body);
      setOriginal(saved);
      setRemoved([]);
      setNewCodes([]);
      setLocations({});
      setReason('');
      setMessage({ tone: 'success', text: 'Cambios guardados.' });
    } catch (error) {
      setMessage({ tone: 'danger', text: describeError(error, 'No se pudo guardar el producto.') });
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className={styles.form}
      noValidate
      aria-label={original ? `Editar ${original.name}` : 'Cargando el producto'}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h2 className={styles.subtitle}>{original ? `Editar ${original.sku}` : 'Cargando…'}</h2>
      {original && (
        <p className={styles.created}>
          {formatCreated(original.createdAt, original.createdBy?.username ?? null)}
        </p>
      )}
      <div className={styles.grid}>
        <Field
          label="Nombre"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        <Select label="Marca" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
          <option value="">Sin marca</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select
          label="Categoría"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value="">Sin categoría</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        {original && (
          <Select
            label="Estado"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'DISCONTINUED')}
          >
            <option value="ACTIVE">Activo</option>
            <option value="DISCONTINUED">Descontinuado</option>
          </Select>
        )}
        {canMargin && (
          <Field
            label="Margen mínimo propio (%)"
            inputMode="decimal"
            value={margin}
            error={marginError}
            onChange={(e) => setMargin(e.target.value)}
          />
        )}
      </div>
      {canMargin && (
        <p className={styles.help}>
          Margen mínimo propio: si lo dejas vacío, el producto usa el de su categoría o, si no
          tiene, el global (Configuración). Si lo pones, manda sobre los dos.
        </p>
      )}

      <AttributeFields
        defs={attributeDefs}
        categoryId={categoryId}
        values={attributeValues}
        errors={attributeErrors}
        onChange={(key, value) => setAttributeValues((before) => ({ ...before, [key]: value }))}
      />

      <fieldset className={styles.group}>
        <legend>Códigos</legend>
        {codes.length > 0 && (
          <ul aria-label="Códigos del producto" className={styles.list}>
            {codes.map((c) => (
              <li key={`${c.type}|${c.code}`} className={styles.row}>
                <span>
                  {c.type === 'INTERNAL' ? PRODUCT.internalCode : CODE_LABELS[c.type as CodeType]}:{' '}
                  {c.code}
                </span>
                {c.type !== 'INTERNAL' && (
                  <RemoveButton
                    aria-label={`Quitar ${c.code}`}
                    onClick={() => setRemoved((before) => [...before, c])}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {newCodes.map((c, index) => (
          <div key={c.key} className={styles.grid}>
            <Select
              label={`Tipo del código ${index + 1}`}
              value={c.type}
              onChange={(e) =>
                setNewCodes((before) =>
                  before.map((x) =>
                    x.key === c.key ? { ...x, type: e.target.value as CodeType } : x,
                  ),
                )
              }
            >
              {Object.entries(CODE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Field
              label={`Código ${index + 1}`}
              value={c.code}
              maxLength={64}
              onChange={(e) =>
                setNewCodes((before) =>
                  before.map((x) => (x.key === c.key ? { ...x, code: e.target.value } : x)),
                )
              }
            />
          </div>
        ))}
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setNewCodes((before) => [...before, { key: nextKey, type: 'OEM', code: '' }]);
              setNextKey((k) => k + 1);
            }}
          >
            Agregar código
          </Button>
        </div>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Ubicación por sucursal</legend>
        <p className={styles.help}>{PRODUCT.locationsHelp}</p>
        <div className={styles.grid}>
          {me.branches.map((b) =>
            assigned.has(b.id) ? (
              <Relocate
                key={b.id}
                productId={original!.id}
                branch={b}
                current={assigned.get(b.id)!}
                zones={zones[b.id] ?? []}
                canRelocate={me.permissions.includes('stock.reubicar')}
                onMoved={(to) =>
                  setOriginal((before) =>
                    before
                      ? {
                          ...before,
                          locations: before.locations.map((l) =>
                            l.branchId === b.id ? { ...l, location: to } : l,
                          ),
                        }
                      : before,
                  )
                }
              />
            ) : (
              <div key={b.id}>
                <LocationPicker
                  label={`Ubicación en ${b.name}`}
                  newCodeLabel={PRODUCT.newLocationCodeIn(b.name)}
                  zones={zones[b.id] ?? []}
                  choice={locations[b.id] ?? NO_LOCATION}
                  onChange={(choice) => setLocations((before) => ({ ...before, [b.id]: choice }))}
                />
              </div>
            ),
          )}
        </div>
      </fieldset>

      {original && (
        <Field
          label="Motivo del cambio (opcional)"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <Notice tone={message?.tone ?? 'danger'}>{message?.text}</Notice>
      <div>
        <Button type="submit" loading={sending} disabled={!original}>
          Guardar cambios
        </Button>
      </div>
      <ConfirmDialog
        open={confirmingDiscontinue}
        title={PRODUCT.discontinueTitle(original?.name ?? '')}
        confirmLabel={PRODUCT.discontinueLabel}
        sending={sending}
        onConfirm={() => void submit(true)}
        onCancel={() => setConfirmingDiscontinue(false)}
      >
        <p>{PRODUCT.discontinueBody}</p>
      </ConfirmDialog>
    </form>
  );
}

/**
 * Zona asignada en una sucursal y, con stock.reubicar, el cambio de zona con motivo (D-07). No es un
 * formulario aparte: va dentro del de edición, así que sus botones no lo envían.
 */
function Relocate(props: {
  productId: string;
  branch: { id: string; name: string };
  current: string;
  zones: Zone[];
  canRelocate: boolean;
  onMoved: (to: string) => void;
}) {
  const { productId, branch, current, zones, canRelocate } = props;
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<LocationChoice>(NO_LOCATION);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [sending, setSending] = useState(false);

  // Enter aquí reubica: no envía el formulario de edición que lo contiene.
  const enterMoves = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void move();
  };

  async function move() {
    if (chosenLocation(to) === '' || reason.trim().length < REASON_MIN_LENGTH) {
      setMessage({ tone: 'danger', text: PRODUCT.relocateMissing });
      return;
    }
    setSending(true);
    setMessage(null);
    try {
      const done = await relocateProduct({
        productId,
        branchId: branch.id,
        location: chosenLocation(to),
        reason: reason.trim(),
      });
      const moved =
        done.movementIds.length > 0
          ? PRODUCT.relocatedMoved(done.quantity)
          : PRODUCT.relocatedEmpty;
      setMessage({
        tone: 'success',
        text: `Reubicado en ${branch.name}: de ${done.from} a ${done.to}.${moved}`,
      });
      setOpen(false);
      setTo(NO_LOCATION);
      setReason('');
      props.onMoved(done.to);
    } catch (error) {
      setMessage({ tone: 'danger', text: describeError(error, 'No se pudo reubicar.') });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.relocate}>
      <p>
        {branch.name}: <strong>{current}</strong>
      </p>
      {canRelocate && !open && (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {PRODUCT.relocate(branch.name)}
        </Button>
      )}
      {open && (
        <div className={styles.grid}>
          <LocationPicker
            label={PRODUCT.relocateTo(branch.name)}
            newCodeLabel={PRODUCT.newLocationCodeIn(branch.name)}
            zones={zones}
            exclude={current}
            choice={to}
            onKeyDown={enterMoves}
            onChange={setTo}
          />
          <Field
            label="Motivo de la reubicación"
            value={reason}
            maxLength={500}
            onKeyDown={enterMoves}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button loading={sending} onClick={() => void move()}>
            Reubicar
          </Button>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
        </div>
      )}
      <Notice tone={message?.tone ?? 'danger'}>{message?.text}</Notice>
    </div>
  );
}
