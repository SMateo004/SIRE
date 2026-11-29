import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import {
  type EquivalentItem,
  fetchEquivalents,
  type Me,
  searchCatalog,
  type SearchItem,
} from '../../api/counter';
import type { CatalogSearchResponse } from '@sisrep/shared';
import { ApiError } from '../../api/errors';
import { formatQuantity } from '../../counter/format';
import { canSeeCost, needsEquivalents, splitMatches, totalStock } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { CounterLayout } from '../counter/CounterLayout';
import { ProductCard } from './ProductCard';
import styles from './SearchScreen.module.css';

export function SearchScreen() {
  return <CounterLayout path="/buscar">{(me) => <Search me={me} />}</CounterLayout>;
}

function Search({ me }: { me: Me }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<SearchItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState<DetectedVehicle | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  const showCost = canSeeCost(me.permissions);
  const canEdit = me.permissions.includes('producto.editar');

  async function run(q: string, cursor?: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setNotice('');
    try {
      const page = await searchCatalog(q, { signal: controller.signal, ...(cursor && { cursor }) });
      setQuery(q);
      setItems((before) => (cursor ? [...before, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
      setVehicle(page.query.detectedVehicle);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setNotice(error instanceof ApiError ? error.message : 'No se pudo buscar.');
    } finally {
      if (pending.current === controller) setLoading(false);
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const q = text.trim();
    if (q !== '') void run(q);
  }

  const { exact, partial } = splitMatches(items);

  return (
    <div className={styles.screen}>
      <form role="search" className={styles.form} onSubmit={submit} noValidate>
        <Field
          label="Buscar por código, nombre o vehículo"
          value={text}
          autoFocus
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" loading={loading}>
          Buscar
        </Button>
      </form>
      <Notice tone="danger">{notice}</Notice>
      {vehicle && query !== null && (
        <p role="status" className={styles.vehicle}>
          {`Vehículo: ${vehicleText(vehicle)}. Se muestran solo los repuestos compatibles.`}
        </p>
      )}
      {query !== null && items.length === 0 && !loading && (
        <p role="status">No hay productos para «{query}».</p>
      )}
      {exact.length > 0 && (
        <ResultList label="Coincidencias" items={exact} showCost={showCost} canEdit={canEdit} />
      )}
      {nextCursor && (
        <Button variant="secondary" loading={loading} onClick={() => void run(query!, nextCursor)}>
          Cargar más
        </Button>
      )}
      {partial.length > 0 && (
        <section className={styles.partials} aria-labelledby="parecidos">
          <h2 id="parecidos" className={styles.subtitle}>
            Parecidos
          </h2>
          <ResultList label="Parecidos" items={partial} showCost={showCost} canEdit={canEdit} />
        </section>
      )}
    </div>
  );
}

type DetectedVehicle = NonNullable<CatalogSearchResponse['query']['detectedVehicle']>;

/** «Toyota Corolla 2010», o sin año si no se escribió. */
export const vehicleText = (v: DetectedVehicle) =>
  [v.make, v.model, v.year ?? undefined].filter((part) => part !== undefined).join(' ');

function ResultList(props: {
  label: string;
  items: SearchItem[];
  showCost: boolean;
  canEdit: boolean;
}) {
  return (
    <ul aria-label={props.label} className={styles.list}>
      {props.items.map((item) => (
        <li key={item.id}>
          <ProductCard item={item} showCost={props.showCost}>
            {needsEquivalents(item) && <Equivalents productId={item.id} />}
            {props.canEdit && (
              <Link
                to="/productos"
                search={{ id: item.id }}
                className={styles.edit}
                aria-label={`Editar ${item.name}`}
              >
                Editar
              </Link>
            )}
          </ProductCard>
        </li>
      ))}
    </ul>
  );
}

const TYPE_LABEL = { IDENTICAL: 'Idéntico', ALTERNATIVE: 'Alternativo' } as const;

/** Sin stock: los equivalentes que sí tienen, con la sucursal donde están (CLAUDE.md §7). */
function Equivalents({ productId }: { productId: string }) {
  const [found, setFound] = useState<EquivalentItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setNotice('');
    try {
      const { items } = await fetchEquivalents(productId);
      setFound(items.filter((i) => totalStock(i) > 0));
    } catch (error) {
      setNotice(error instanceof ApiError ? error.message : 'No se pudieron cargar.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.equivalents}>
      <Notice tone="danger">{notice}</Notice>
      {found === null ? (
        <Button variant="secondary" loading={loading} onClick={() => void load()}>
          Ver equivalentes con stock
        </Button>
      ) : found.length === 0 ? (
        <p role="status">Ningún equivalente tiene stock.</p>
      ) : (
        <ul aria-label="Equivalentes con stock" className={styles.list}>
          {found.map((e) => (
            <li key={e.id}>
              <article aria-label={e.name} className={styles.equivalent}>
                <p>
                  <strong>{e.name}</strong> <span>{TYPE_LABEL[e.equivalenceType]}</span>
                </p>
                <ul className={styles.branches}>
                  {e.stock
                    .filter((s) => Number(s.quantity) > 0)
                    .map((s) => (
                      <li key={s.branchId}>
                        {s.branchName}: {formatQuantity(s.quantity)}
                        {s.location && ` · ${s.location}`}
                      </li>
                    ))}
                </ul>
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
