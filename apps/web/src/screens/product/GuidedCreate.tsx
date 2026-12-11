import { MissingList } from '../../design/MissingList';
import { AttributeFields, useAttributeDefinitions } from './AttributeFields';
import { type AttributeValues, buildAttributes } from './attribute-rules';
import { useEffect, useState } from 'react';
import {
  type CodeType,
  createGuidedProduct,
  fetchBrands,
  fetchCategories,
  fetchZones,
  type GuidedQuote,
  type Me,
  type Product,
  quoteGuidedSetup,
  type Zone,
} from '../../api/counter';
import { formatBs, formatPrice } from '../../counter/format';
import { LOCATION_MAX_LENGTH } from '@sisrep/shared';
import { PRODUCT } from '../../copy/glossary';
import { rateToPercent } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { Select } from '../../design/Select';
import { describeError } from './describe-error';
import {
  extraInput,
  type GuidedDraft,
  localUnitCost,
  missingFields,
  percentInput,
  type PriceMode,
  purchaseCostInput,
  quantityInput,
} from './guided-rules';
import styles from './ProductScreen.module.css';

/** Permisos del alta guiada: los mismos que exige la API (POST /productos/alta-guiada). */
export const GUIDED_PERMISSIONS = [
  'producto.crear',
  'precio.editar',
  'margen.ver',
  'compra.registrar_costo',
  'stock.ajustar',
] as const;

const CODE_LABELS: Record<CodeType, string> = {
  OEM: 'OEM (original)',
  SUPPLIER: 'Del proveedor',
  EAN: 'EAN (código de barras)',
  OTHER: 'Otro',
};

const LEVEL_TEXT: Record<NonNullable<GuidedQuote['level']>, string> = {
  PRODUCT: 'el margen mínimo propio',
  CATEGORY: 'el margen mínimo de la categoría',
  GLOBAL: 'el margen mínimo global',
};

/** Opción del selector de ubicación que abre el campo de zona nueva. */
const NEW_ZONE = '__nueva__';

const percent = (rate: string) => `${rateToPercent(rate).replace('.', ',')} %`;
/** Precio con 2 decimales, o con 4 si los tiene (el que sale del margen objetivo). */
export const price = formatPrice;
const unit = (text: string) => formatBs(text, 4);

const today = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  dateStyle: 'long',
});

export interface GuidedResult {
  product: Product;
  price: string;
  quantity: string;
  branchId: string;
}

interface NewCode {
  key: number;
  type: CodeType;
  code: string;
}

/**
 * Alta de producto como un solo flujo guiado (docs/informes/alta-producto.md): datos, costo y
 * precio. El costo unitario usa el prorrateo de las compras; el precio y el margen los calcula la
 * API con la fórmula de la venta. «Crear producto» queda deshabilitado mientras falte algo, y la API
 * vuelve a exigir lo mismo.
 */
export function GuidedCreate(props: { me: Me; onCreated: (result: GuidedResult) => void }) {
  const { me } = props;
  const [brands, setBrands] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [zones, setZones] = useState<Record<string, Zone[]>>({});
  const [branchId, setBranchId] = useState(me.activeBranchId ?? me.branches[0]?.id ?? '');
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [brandId, setBrandId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [codes, setCodes] = useState<NewCode[]>([]);
  const attributeDefs = useAttributeDefinitions();
  const [attributeValues, setAttributeValues] = useState<AttributeValues>({});
  const [nextKey, setNextKey] = useState(1);
  const [zone, setZone] = useState('');
  const [newZone, setNewZone] = useState('');
  const [quantity, setQuantity] = useState('');
  const [purchaseCost, setPurchaseCost] = useState('');
  const [freight, setFreight] = useState('');
  const [customs, setCustoms] = useState('');
  const [other, setOther] = useState('');
  const [mode, setMode] = useState<PriceMode>('MARGIN');
  const [targetMargin, setTargetMargin] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [ownMargin, setOwnMargin] = useState('');
  const [quote, setQuote] = useState<GuidedQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let mounted = true;
    void Promise.all([fetchBrands(), fetchCategories()]).then(
      ([b, c]) => {
        if (!mounted) return;
        setBrands(b);
        setCategories(c);
      },
      () => mounted && setMessage('No se pudieron cargar marcas y categorías.'),
    );
    return () => {
      mounted = false;
    };
  }, []);

  // El stock inicial entra en la sucursal activa: si se elige otra arriba, el formulario la sigue.
  useEffect(() => {
    if (!me.activeBranchId) return;
    setBranchId(me.activeBranchId);
    setZone('');
    setNewZone('');
  }, [me.activeBranchId]);

  useEffect(() => {
    if (!branchId || zones[branchId]) return;
    let mounted = true;
    fetchZones(branchId).then(
      ({ items }) => mounted && setZones((before) => ({ ...before, [branchId]: items })),
      () => mounted && setZones((before) => ({ ...before, [branchId]: [] })),
    );
    return () => {
      mounted = false;
    };
  }, [branchId, zones]);

  const location = zone === NEW_ZONE ? newZone.trim() : zone;
  const draft: GuidedDraft = {
    name,
    location,
    quantity,
    purchaseCost,
    freight,
    customs,
    other,
    mode,
    targetMargin,
    price: salePrice,
  };
  const builtAttributes = buildAttributes(attributeDefs, categoryId, attributeValues);
  const missing = [
    ...missingFields(draft),
    ...builtAttributes.missing,
    ...attributeDefs
      .filter((d) => d.key in builtAttributes.errors)
      .map((d) => `${d.label} (número)`),
  ];
  const cost = localUnitCost(draft);
  const ownRate = ownMargin.trim() === '' ? null : percentInput(ownMargin);
  const ownMarginError =
    ownMargin.trim() !== '' && ownRate === null
      ? 'Margen entre 0 y 99,99 %, con hasta 2 decimales.'
      : '';

  // Precio y margen: los calcula la API cada vez que cambia algo que los mueve.
  const quoteKey = JSON.stringify(
    cost && !ownMarginError
      ? {
          purchaseCost: cost.purchaseCost,
          quantity: cost.quantity,
          freight: extraInput(freight),
          customs: extraInput(customs),
          otherCosts: extraInput(other),
          categoryId: categoryId || null,
          minMargin: ownRate,
          ...(mode === 'MARGIN'
            ? { targetMargin: percentInput(targetMargin) }
            : { price: purchaseCostInput(salePrice) }),
        }
      : null,
  );
  useEffect(() => {
    const body = JSON.parse(quoteKey) as Parameters<typeof quoteGuidedSetup>[0] | null;
    const asked = body && ('targetMargin' in body ? body.targetMargin : body.price);
    if (!body || !asked) {
      setQuote(null);
      setQuoteError('');
      setQuoting(false);
      return;
    }
    let mounted = true;
    setQuoting(true);
    const timer = setTimeout(() => {
      quoteGuidedSetup(body).then(
        (result) => {
          if (!mounted) return;
          setQuote(result);
          setQuoteError('');
          setQuoting(false);
        },
        (error: unknown) => {
          if (!mounted) return;
          setQuote(null);
          setQuoteError(describeError(error, 'No se pudo calcular el precio.'));
          setQuoting(false);
        },
      );
    }, 300);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [quoteKey]);

  const belowMinimum = quote?.belowMinimum === true;
  const blocked =
    missing.length > 0 || ownMarginError !== '' || quoting || !quote || belowMinimum || sending;

  /** Al cambiar de modo, el otro campo arranca con el valor que ya calculó la API. */
  function switchMode(next: PriceMode) {
    if (next === mode) return;
    if (quote) {
      if (next === 'PRICE') setSalePrice(quote.price.replace(/\.?0+$/, '').replace('.', ','));
      else setTargetMargin(rateToPercent(quote.margin).replace('.', ','));
    }
    setMode(next);
  }

  async function submit() {
    if (blocked || !quote) return;
    setSending(true);
    setMessage('');
    const added = codes
      .filter((c) => c.code.trim() !== '')
      .map((c) => ({ type: c.type, code: c.code.trim() }));
    const body: Record<string, unknown> = {
      name: name.trim(),
      branchId,
      location,
      ...(zone === NEW_ZONE ? { newZone: true } : {}),
      purchaseCost: purchaseCostInput(purchaseCost),
      quantity: quantityInput(quantity),
      freight: extraInput(freight),
      customs: extraInput(customs),
      otherCosts: extraInput(other),
      price: quote.price,
    };
    if (sku.trim() !== '') body['sku'] = sku.trim();
    if (brandId) body['brandId'] = brandId;
    if (categoryId) body['categoryId'] = categoryId;
    if (added.length > 0) body['codes'] = added;
    if (Object.keys(builtAttributes.attributes).length > 0)
      body['attributes'] = builtAttributes.attributes;
    if (ownRate !== null) body['minMargin'] = ownRate;
    try {
      const product = await createGuidedProduct(body);
      props.onCreated({
        product,
        price: quote.price,
        quantity: quantityInput(quantity)!,
        branchId,
      });
    } catch (error) {
      setMessage(describeError(error, 'No se pudo crear el producto.'));
    } finally {
      setSending(false);
    }
  }

  const branchName = me.branches.find((b) => b.id === branchId)?.name ?? 'la sucursal';
  const branchZones = zones[branchId] ?? [];

  return (
    <form
      className={styles.form}
      noValidate
      aria-label="Nuevo producto"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h2 className={styles.subtitle}>Nuevo producto</h2>
      <p className={styles.created}>
        {`Alta: ${today.format(new Date())} · ${me.user.username} (se registran solos al crear)`}
      </p>

      <fieldset className={styles.group}>
        <legend>1. Datos</legend>
        <div className={styles.grid}>
          <Field
            label="Nombre"
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
          <Field
            label={PRODUCT.sku}
            value={sku}
            maxLength={64}
            onChange={(e) => setSku(e.target.value)}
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
        </div>
        <AttributeFields
          defs={attributeDefs}
          categoryId={categoryId}
          values={attributeValues}
          errors={builtAttributes.errors}
          onChange={(key, value) => setAttributeValues((before) => ({ ...before, [key]: value }))}
        />
        {codes.map((c, index) => (
          <div key={c.key} className={styles.grid}>
            <Select
              label={`Tipo del código ${index + 1}`}
              value={c.type}
              onChange={(e) =>
                setCodes((before) =>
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
                setCodes((before) =>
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
              setCodes((before) => [...before, { key: nextKey, type: 'OEM', code: '' }]);
              setNextKey((k) => k + 1);
            }}
          >
            Agregar código
          </Button>
        </div>
        <div className={styles.grid}>
          {me.branches.length > 1 && (
            <Select
              label="Sucursal del stock inicial"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setZone('');
                setNewZone('');
              }}
            >
              {me.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
          <Select
            label={`Ubicación en ${branchName}`}
            value={zone}
            onChange={(e) => setZone(e.target.value)}
          >
            <option value="">{PRODUCT.chooseLocation}</option>
            {branchZones.map((z) => (
              <option key={z.code} value={z.code}>
                {PRODUCT.locationOption(z.code, z.products)}
              </option>
            ))}
            <option value={NEW_ZONE}>{PRODUCT.newLocation}</option>
          </Select>
          {zone === NEW_ZONE && (
            <Field
              label={PRODUCT.newLocationCode}
              value={newZone}
              maxLength={LOCATION_MAX_LENGTH}
              onChange={(e) => setNewZone(e.target.value)}
            />
          )}
        </div>
        <p className={styles.help}>{PRODUCT.locationHelp}</p>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>2. Costo</legend>
        <div className={styles.grid}>
          <Field
            label="Precio de compra unitario (Bs)"
            inputMode="decimal"
            value={purchaseCost}
            onChange={(e) => setPurchaseCost(e.target.value)}
          />
          <Field
            label="Cantidad inicial"
            inputMode="numeric"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <Field
            label="Flete (Bs)"
            inputMode="decimal"
            value={freight}
            onChange={(e) => setFreight(e.target.value)}
          />
          <Field
            label="Aduana (Bs)"
            inputMode="decimal"
            value={customs}
            onChange={(e) => setCustoms(e.target.value)}
          />
          <Field
            label="Otros costos (Bs)"
            inputMode="decimal"
            value={other}
            onChange={(e) => setOther(e.target.value)}
          />
        </div>
        <div role="status" aria-label={PRODUCT.unitCost} className={styles.breakdown}>
          {cost ? (
            <>
              <p>
                <strong>{PRODUCT.unitCostLine(unit(cost.unitCost))}</strong>
              </p>
              <p>
                {PRODUCT.unitCostDetail({
                  purchase: unit(cost.purchaseCost),
                  freight: formatBs(extraInput(freight)!),
                  customs: formatBs(extraInput(customs)!),
                  other: formatBs(extraInput(other)!),
                  extras: formatBs(cost.extrasTotal),
                  quantity: cost.quantity,
                })}
              </p>
            </>
          ) : (
            <p className={styles.help}>{PRODUCT.unitCostHint}</p>
          )}
        </div>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>3. Precio</legend>
        <div role="radiogroup" aria-label="Cómo fijar el precio" className={styles.modes}>
          <label>
            <input
              type="radio"
              name="modo-precio"
              checked={mode === 'MARGIN'}
              onChange={() => switchMode('MARGIN')}
            />{' '}
            Por margen objetivo
          </label>
          <label>
            <input
              type="radio"
              name="modo-precio"
              checked={mode === 'PRICE'}
              onChange={() => switchMode('PRICE')}
            />{' '}
            Por precio
          </label>
        </div>
        <div className={styles.grid}>
          {mode === 'MARGIN' ? (
            <Field
              label="Margen objetivo (%)"
              inputMode="decimal"
              value={targetMargin}
              onChange={(e) => setTargetMargin(e.target.value)}
            />
          ) : (
            <Field
              label="Precio de venta (Bs)"
              inputMode="decimal"
              value={salePrice}
              onChange={(e) => setSalePrice(e.target.value)}
            />
          )}
          <Field
            label="Margen mínimo propio (%, opcional)"
            inputMode="decimal"
            value={ownMargin}
            error={ownMarginError}
            onChange={(e) => setOwnMargin(e.target.value)}
          />
        </div>
        <dl aria-label="Precio y margen" className={styles.result}>
          <div>
            <dt>Precio de venta</dt>
            <dd>{quote ? price(quote.price) : '—'}</dd>
          </div>
          <div>
            <dt>Margen</dt>
            <dd>{quote ? percent(quote.margin) : '—'}</dd>
          </div>
          <div>
            <dt>Margen mínimo que aplica</dt>
            <dd>
              {quote
                ? quote.minMargin && quote.level
                  ? `${percent(quote.minMargin)}, ${LEVEL_TEXT[quote.level]}`
                  : 'ninguno configurado'
                : '—'}
            </dd>
          </div>
        </dl>
        {quote && (
          <p className={styles.help}>
            {`Margen después de IVA ${percent(quote.taxes.iva)} e IT ${percent(quote.taxes.it)} y del costo unitario ${unit(quote.cost.unitCost)}: lo calcula el sistema con la fórmula de la venta.`}
          </p>
        )}
        {belowMinimum && quote?.minMargin && quote.level && (
          <Notice tone="danger">
            {`El precio ${price(quote.price)} deja un margen de ${percent(quote.margin)}, menor que ${LEVEL_TEXT[quote.level]} (${percent(quote.minMargin)}). Sube el precio o el margen objetivo, o cambia el margen mínimo propio.`}
          </Notice>
        )}
        <Notice tone="danger">{quoteError}</Notice>
      </fieldset>

      <MissingList intro="Para crear el producto falta:" items={missing} />
      <Notice tone="danger">{message}</Notice>
      <div>
        <Button type="submit" loading={sending} disabled={blocked}>
          Crear producto
        </Button>
      </div>
    </form>
  );
}
