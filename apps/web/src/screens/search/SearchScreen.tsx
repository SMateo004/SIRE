import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type EquivalentItem,
  fetchEquivalents,
  type Me,
  searchCatalog,
  type SearchItem,
} from '../../api/counter';
import type { CatalogSearchResponse } from '@sisrep/shared';
import { ApiError } from '../../api/errors';
import { SUGGEST_DELAY_MS, SUGGEST_MIN_LENGTH } from '../counter/ProductPicker';
import { formatQuantity } from '../../counter/format';
import { canSeeCost, needsEquivalents, splitMatches, totalStock } from '../../counter/rules';
import { EMPTY, SEARCH, SHORTCUTS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { EmptyState } from '../../design/EmptyState';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import { useShortcuts } from '../../design/useShortcuts';
import { CounterLayout } from '../counter/CounterLayout';
import { Location, ProductCard } from './ProductCard';
import styles from './SearchScreen.module.css';

export function SearchScreen() {
  return (
    <CounterLayout path="/buscar" shortcuts={[SHORTCUTS.search, SHORTCUTS.clear]}>
      {(me) => <Search me={me} />}
    </CounterLayout>
  );
}

function Search({ me }: { me: Me }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<SearchItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState<DetectedVehicle | null>(null);
  const [facets, setFacets] = useState<AttributeFacet[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const showCost = canSeeCost(me.permissions);
  const canEdit = me.permissions.includes('producto.editar');

  async function run(q: string, cursor?: string, attrs: Record<string, string> = {}) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setNotice('');
    try {
      // Primero los resultados; las facetas llegan aparte, sin demorar la lista (con muchas coincidencias
      // calcularlas pesa casi tanto como buscar).
      const page = await searchCatalog(q, {
        signal: controller.signal,
        attrs,
        facets: 'none',
        ...(cursor && { cursor }),
      });
      setQuery(q);
      setPicked(attrs);
      if (!cursor) {
        void searchCatalog(q, { signal: controller.signal, attrs, facets: 'only' })
          .then((result) => {
            if (pending.current === controller) setFacets(result.facets.attributes);
          })
          .catch(() => {
            if (pending.current === controller) setFacets([]);
          });
      }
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

  // Resultados al escribir, sin Enter: después de una pausa busca lo escrito. Enter sigue buscando ya.
  useEffect(() => {
    const q = text.trim();
    if (q.length < SUGGEST_MIN_LENGTH || q === query) return;
    const timer = setTimeout(() => void run(q), SUGGEST_DELAY_MS);
    return () => clearTimeout(timer);
    // run cambia en cada render; lo que dispara es el texto.
  }, [text, query]);

  /** Esc o «Limpiar»: deja la pantalla como al entrar, con el cursor en el campo. */
  function clear() {
    pending.current?.abort();
    setText('');
    setQuery(null);
    setItems([]);
    setNextCursor(null);
    setVehicle(null);
    setFacets([]);
    setPicked({});
    setNotice('');
    setLoading(false);
    field.current?.focus();
  }
  useShortcuts({ Escape: clear });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const q = text.trim();
    if (q !== '') void run(q);
  }

  /** Un valor por atributo: tocar el elegido lo quita. La búsqueda se repite con los filtros. */
  function pick(key: string, value: string) {
    const next = { ...picked };
    if (next[key] === value) delete next[key];
    else next[key] = value;
    if (query !== null) void run(query, undefined, next);
  }

  const { exact, partial } = splitMatches(items);

  return (
    <div className={styles.screen}>
      <form role="search" className={styles.form} onSubmit={submit} noValidate>
        <Field
          ref={field}
          label={SEARCH.field}
          value={text}
          autoFocus
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" loading={loading}>
          Buscar
        </Button>
        <Button variant="secondary" onClick={clear} aria-keyshortcuts="Escape">
          {SEARCH.clear}
        </Button>
      </form>
      <Notice tone="danger">{notice}</Notice>
      {vehicle && query !== null && (
        <p role="status" className={styles.vehicle}>
          {`Vehículo: ${vehicleText(vehicle)}. Se muestran solo los repuestos compatibles.`}
        </p>
      )}
      {query === null && text.trim() === '' && (
        <EmptyState title={EMPTY.searchStart.title} hint={EMPTY.searchStart.hint} />
      )}
      {query !== null && items.length === 0 && !loading && (
        <EmptyState title={EMPTY.search.title(query)} hint={EMPTY.search.hint} />
      )}
      {(facets.length > 0 || Object.keys(picked).length > 0) && (
        <Facets
          facets={facets}
          picked={picked}
          onPick={pick}
          onClear={() => query !== null && void run(query)}
        />
      )}
      {exact.length > 0 && (
        <ResultList label="Coincidencias" items={exact} showCost={showCost} canEdit={canEdit} />
      )}
      {nextCursor && (
        <Button
          variant="secondary"
          loading={loading}
          onClick={() => void run(query!, nextCursor, picked)}
        >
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
type AttributeFacet = CatalogSearchResponse['facets']['attributes'][number];

const facetValueText = (value: string | number | boolean) =>
  typeof value === 'boolean' ? (value ? SEARCH.yes : SEARCH.no) : String(value);

/** Los atributos que el admin marcó como filtrables, con los valores que hay en los resultados. */
function Facets(props: {
  facets: AttributeFacet[];
  picked: Record<string, string>;
  onPick: (key: string, value: string) => void;
  onClear: () => void;
}) {
  return (
    <section aria-label={SEARCH.filtersTitle} className={styles.facets}>
      <h2 className={styles.facetsTitle}>{SEARCH.filtersTitle}</h2>
      {props.facets.map((facet) => (
        <div key={facet.key} role="group" aria-label={facet.label} className={styles.facetGroup}>
          <span className={styles.facetName}>{facet.label}</span>
          {facet.values.map((v) => {
            const value = String(v.value);
            return (
              <button
                key={value}
                type="button"
                className={styles.facetValue}
                aria-pressed={props.picked[facet.key] === value}
                onClick={() => props.onPick(facet.key, value)}
              >
                {`${facetValueText(v.value)} (${v.count})`}
              </button>
            );
          })}
        </div>
      ))}
      {Object.keys(props.picked).length > 0 && (
        <Button variant="secondary" onClick={props.onClear}>
          {SEARCH.clearFilters}
        </Button>
      )}
    </section>
  );
}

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

const TYPE_LABEL = SEARCH.equivalentTypes;

/**
 * Sin stock: los equivalentes que sí tienen, con la sucursal y la ubicación donde están
 * (CLAUDE.md §7). Se piden solos al mostrar la tarjeta; si falla, se puede reintentar.
 */
function Equivalents({ productId }: { productId: string }) {
  const [found, setFound] = useState<EquivalentItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setNotice('');
      try {
        const { items } = await fetchEquivalents(productId);
        if (signal?.aborted) return;
        setFound(items.filter((i) => totalStock(i) > 0));
      } catch (error) {
        if (signal?.aborted) return;
        setNotice(error instanceof ApiError ? error.message : 'No se pudieron cargar.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [productId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <section className={styles.equivalents} aria-label="Equivalentes">
      <h4 className={styles.equivalentsTitle}>{SEARCH.equivalentsTitle}</h4>
      <Notice tone="danger">{notice}</Notice>
      {found === null ? (
        loading ? (
          <p role="status">Buscando equivalentes con stock…</p>
        ) : (
          <Button variant="secondary" onClick={() => void load()}>
            Reintentar
          </Button>
        )
      ) : found.length === 0 ? (
        <p role="status">Ningún equivalente tiene stock.</p>
      ) : (
        <ul aria-label={SEARCH.equivalentsTitle} className={styles.equivalentList}>
          {found.map((e) => (
            <li key={e.id}>
              <article aria-label={e.name} className={styles.equivalent}>
                <p>
                  <strong>{e.name}</strong>{' '}
                  <span className={styles.type}>{TYPE_LABEL[e.equivalenceType]}</span>
                </p>
                <ul className={styles.branches}>
                  {e.stock
                    .filter((s) => Number(s.quantity) > 0)
                    .map((s) => (
                      <li key={s.branchId}>
                        {s.branchName}: {formatQuantity(s.quantity)}
                        {s.location && (
                          <>
                            {' · '}
                            <Location code={s.location} />
                          </>
                        )}
                      </li>
                    ))}
                </ul>
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
