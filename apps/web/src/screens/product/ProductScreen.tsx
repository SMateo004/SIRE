import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import {
  type CodeType,
  createProduct,
  fetchBrands,
  fetchCategories,
  fetchProduct,
  type Me,
  type Product,
  updateProduct,
} from '../../api/counter';
import { ApiError } from '../../api/errors';
import { percentToRate, rateToPercent } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { CounterLayout } from '../counter/CounterLayout';
import { ProductPicker } from '../counter/ProductPicker';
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

/** El mensaje de la API con sus observaciones, sin textos internos de otros errores. */
export function describeError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.issues.length === 0) return error.message;
  return `${error.message}: ${error.issues.map((i) => i.message).join('; ')}`;
}

function Products({ me }: { me: Me }) {
  const { id }: { id?: string } = useSearch({ strict: false });
  const navigate = useNavigate();
  const canCreate = me.permissions.includes('producto.crear');
  const canEdit = me.permissions.includes('producto.editar');
  // Lo guarda el padre: el formulario se vuelve a montar al pasar de alta a edición.
  const [created, setCreated] = useState('');

  return (
    <div className={styles.screen}>
      {canEdit && (
        <ProductPicker
          label="Buscar un producto para editar"
          onlySellable={false}
          onPick={(item) => void navigate({ to: '/productos', search: { id: item.id } })}
        />
      )}
      <Notice tone="success">{id ? created : ''}</Notice>
      {id ? (
        <ProductForm key={id} me={me} id={id} />
      ) : canCreate ? (
        <ProductForm
          key="nuevo"
          me={me}
          onCreated={(product) => {
            setCreated(`Producto creado: ${product.sku}.`);
            void navigate({ to: '/productos', search: { id: product.id } });
          }}
        />
      ) : null}
    </div>
  );
}

interface NewCode {
  key: number;
  type: CodeType;
  code: string;
}

type Message = { tone: 'success' | 'danger'; text: string } | null;

/**
 * Alta (sin id) o edición. En la edición viaja solo lo que cambió, con agregar y quitar códigos. La
 * ubicación ya asignada no se cambia aquí: es una reubicación con motivo (stock.reubicar, D-07).
 */
function ProductForm(props: { me: Me; id?: string; onCreated?: (product: Product) => void }) {
  const { me, id } = props;
  const canMargin =
    me.permissions.includes('precio.editar') && me.permissions.includes('margen.ver');
  const [brands, setBrands] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [original, setOriginal] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [brandId, setBrandId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'DISCONTINUED'>('ACTIVE');
  const [margin, setMargin] = useState('');
  const [marginError, setMarginError] = useState('');
  const [removed, setRemoved] = useState<{ type: string; code: string }[]>([]);
  const [newCodes, setNewCodes] = useState<NewCode[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [locations, setLocations] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [sending, setSending] = useState(false);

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
    if (id) {
      fetchProduct(id).then(
        (p) => {
          if (!mounted) return;
          setOriginal(p);
          setName(p.name);
          setBrandId(p.brandId ?? '');
          setCategoryId(p.categoryId ?? '');
          setStatus(p.status);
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
      .filter((b) => !assigned.has(b.id) && (locations[b.id] ?? '').trim() !== '')
      .map((b) => ({ branchId: b.id, location: locations[b.id]!.trim() }));
    const body: Record<string, unknown> = {};

    if (!original) {
      body['name'] = name.trim();
      if (sku.trim() !== '') body['sku'] = sku.trim();
      if (brandId) body['brandId'] = brandId;
      if (categoryId) body['categoryId'] = categoryId;
      if (added.length > 0) body['codes'] = added;
      if (newLocations.length > 0) body['locations'] = newLocations;
      if (minMargin) body['minMargin'] = minMargin;
      return body;
    }
    if (name.trim() !== original.name) body['name'] = name.trim();
    if ((brandId || null) !== original.brandId) body['brandId'] = brandId || null;
    if ((categoryId || null) !== original.categoryId) body['categoryId'] = categoryId || null;
    if (status !== original.status) body['status'] = status;
    if (added.length > 0) body['addCodes'] = added;
    if (removed.length > 0) body['removeCodes'] = removed;
    if (newLocations.length > 0) body['locations'] = newLocations;
    if (canMargin && minMargin !== (original.minMargin ?? null)) body['minMargin'] = minMargin;
    if (Object.keys(body).length > 0 && reason.trim() !== '') body['reason'] = reason.trim();
    return body;
  }

  async function submit() {
    setMessage(null);
    if (name.trim() === '') {
      setMessage({ tone: 'danger', text: 'El nombre es obligatorio.' });
      return;
    }
    const body = buildBody();
    if (body === null) return;
    if (original && Object.keys(body).length === 0) {
      setMessage({ tone: 'danger', text: 'No hay cambios para guardar.' });
      return;
    }
    setSending(true);
    try {
      if (original) {
        const saved = await updateProduct(original.id, body);
        setOriginal(saved);
        setRemoved([]);
        setNewCodes([]);
        setLocations({});
        setReason('');
        setMessage({ tone: 'success', text: 'Cambios guardados.' });
      } else {
        props.onCreated?.(await createProduct(body));
      }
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
      aria-label={original ? `Editar ${original.name}` : 'Nuevo producto'}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h2 className={styles.subtitle}>
        {original ? `Editar ${original.sku}` : id ? 'Cargando…' : 'Nuevo producto'}
      </h2>
      <div className={styles.grid}>
        <Field
          label="Nombre"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        {!original && (
          <Field
            label="SKU (vacío: lo genera el sistema)"
            value={sku}
            maxLength={64}
            onChange={(e) => setSku(e.target.value)}
          />
        )}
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

      <fieldset className={styles.group}>
        <legend>Códigos</legend>
        {codes.length > 0 && (
          <ul aria-label="Códigos del producto" className={styles.list}>
            {codes.map((c) => (
              <li key={`${c.type}|${c.code}`} className={styles.row}>
                <span>
                  {c.type === 'INTERNAL' ? 'Interno (SKU)' : CODE_LABELS[c.type as CodeType]}:{' '}
                  {c.code}
                </span>
                {c.type !== 'INTERNAL' && (
                  <Button
                    variant="secondary"
                    aria-label={`Quitar ${c.code}`}
                    onClick={() => setRemoved((before) => [...before, c])}
                  >
                    Quitar
                  </Button>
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
        <p className={styles.help}>
          Una zona por sucursal. Para cambiar una ya asignada se registra una reubicación.
        </p>
        <div className={styles.grid}>
          {me.branches.map((b) =>
            assigned.has(b.id) ? (
              <p key={b.id}>
                {b.name}: {assigned.get(b.id)}
              </p>
            ) : (
              <Field
                key={b.id}
                label={`Ubicación en ${b.name}`}
                value={locations[b.id] ?? ''}
                maxLength={40}
                onChange={(e) => setLocations((before) => ({ ...before, [b.id]: e.target.value }))}
              />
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
        <Button type="submit" loading={sending} disabled={Boolean(id) && !original}>
          {original ? 'Guardar cambios' : 'Crear producto'}
        </Button>
      </div>
    </form>
  );
}
