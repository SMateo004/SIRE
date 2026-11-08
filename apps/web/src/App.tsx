import { useEffect, useMemo, useRef, useState } from 'react';
import { EXAMPLE_QUERIES, PRODUCTS, PRODUCT_BY_ID, type Product } from './proto/data';
import { notesToMarkdown } from './proto/notes';
import {
  formatAmount,
  formatBp,
  formatPercent,
  isBelowMinimum,
  marginCalculation,
  marginPercent,
  minMargin,
  prorate,
  TAX_BP,
} from './proto/pricing';
import { buildIndex, search } from './proto/search';

type Role = 'admin' | 'empleado';
type Tab = 'mostrador' | 'ingreso' | 'apuntes';

interface Line {
  id: string;
  qty: number;
  priceCents: number;
}

const FORMULA_TAG = 'fórmula pendiente de contador';
const MAX_RESULTS = 40;

function FormulaTag() {
  return <span className="tag tag-warn">{FORMULA_TAG}</span>;
}

function MarginDetail({ priceCents, costCents }: { priceCents: number; costCents: number }) {
  return (
    <div className="margin">
      <div>
        <strong>Margen {formatPercent(marginPercent(priceCents, costCents))}</strong> <FormulaTag />
      </div>
      <code>{marginCalculation(priceCents, costCents)}</code>
    </div>
  );
}

export function App() {
  const [role, setRole] = useState<Role>('admin');
  const [tab, setTab] = useState<Tab>('mostrador');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [sold, setSold] = useState<Record<string, number>>({});
  const [authorizedFor, setAuthorizedFor] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const index = useMemo(() => buildIndex(PRODUCTS), []);
  const hits = useMemo(() => search(index, query), [index, query]);
  const isAdmin = role === 'admin';
  const stockOf = (p: Product) => p.stock - (sold[p.id] ?? 0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
      if (event.key === '/' && !typing) {
        event.preventDefault();
        setTab('mostrador');
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (tab === 'mostrador') searchRef.current?.focus();
  }, [tab]);

  // La autorización queda atada a estas líneas exactas: producto, cantidad y precio.
  const signature = JSON.stringify(lines);
  const authorized = authorizedFor === signature && lines.length > 0;

  const addToSale = (product: Product) => {
    if (stockOf(product) <= 0) return;
    setNotice(null);
    setLines((current) => {
      const existing = current.find((l) => l.id === product.id);
      if (existing) {
        return current.map((l) =>
          l.id === product.id ? { ...l, qty: Math.min(l.qty + 1, stockOf(product)) } : l,
        );
      }
      return [...current, { id: product.id, qty: 1, priceCents: product.priceCents }];
    });
  };
  const updateLine = (id: string, change: Partial<Line>) =>
    setLines((current) => current.map((l) => (l.id === id ? { ...l, ...change } : l)));
  const removeLine = (id: string) => setLines((current) => current.filter((l) => l.id !== id));

  const productOf = (line: Line) => PRODUCT_BY_ID.get(line.id)!;
  const belowMinimum = lines.filter((l) => {
    const p = productOf(l);
    return isBelowMinimum(l.priceCents, p.costCents, minMargin(p).bp);
  });
  const needsAuthorization = belowMinimum.length > 0 && !authorized;
  const total = lines.reduce((sum, l) => sum + l.priceCents * l.qty, 0);

  const confirmSale = () => {
    setSold((current) => {
      const next = { ...current };
      for (const l of lines) next[l.id] = (next[l.id] ?? 0) + l.qty;
      return next;
    });
    setLines([]);
    setAuthorizedFor(null);
    setNotice('Venta simulada. No se guardó nada: al recargar la página vuelve todo como estaba.');
  };

  const renderStock = (p: Product) => {
    const stock = stockOf(p);
    return stock > 0 ? (
      <span className="value">{stock}</span>
    ) : (
      <span className="value out">Sin stock</span>
    );
  };

  return (
    <div className="app">
      <div className="banner" role="note">
        <strong>Prototipo, datos inventados</strong>
        <span>
          Precios y costos de ejemplo, sin moneda: no son bolivianos ni valores definitivos.
        </span>
      </div>

      <header className="top">
        <h1>SIS REP</h1>
        <nav className="tabs" aria-label="Secciones">
          <button aria-pressed={tab === 'mostrador'} onClick={() => setTab('mostrador')}>
            Mostrador
          </button>
          <button aria-pressed={tab === 'ingreso'} onClick={() => setTab('ingreso')}>
            Ingreso de mercadería
          </button>
          <button aria-pressed={tab === 'apuntes'} onClick={() => setTab('apuntes')}>
            Apuntes
          </button>
        </nav>
        <div className="role" role="group" aria-label="Perfil">
          <span>Perfil</span>
          <button aria-pressed={isAdmin} onClick={() => setRole('admin')}>
            Admin
          </button>
          <button aria-pressed={!isAdmin} onClick={() => setRole('empleado')}>
            Empleado
          </button>
        </div>
      </header>

      {tab === 'apuntes' ? (
        <Notes />
      ) : tab === 'ingreso' ? (
        <Intake isAdmin={isAdmin} />
      ) : (
        <main className="counter">
          <section className="results" aria-label="Buscador">
            <input
              ref={searchRef}
              className="search"
              aria-label="Buscar repuesto"
              placeholder="Código interno, OEM, proveedor, nombre o vehículo"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('');
                if (e.key === 'Enter') {
                  const first = hits.find((h) => stockOf(h.product) > 0);
                  if (first) addToSale(first.product);
                }
              }}
            />

            {query.trim() === '' && (
              <div className="examples">
                <span>Prueba con:</span>
                {EXAMPLE_QUERIES.map((q) => (
                  <button key={q} className="chip" onClick={() => setQuery(q)}>
                    {q}
                  </button>
                ))}
                <p>
                  {PRODUCTS.length} productos de ejemplo. Enter agrega el primero con stock; la
                  tecla / vuelve al buscador.
                </p>
              </div>
            )}

            {query.trim() !== '' && (
              <p className="count" role="status">
                {hits.length === 0
                  ? 'Sin resultados.'
                  : `${hits.length} resultado${hits.length === 1 ? '' : 's'}`}
              </p>
            )}

            <ul className="list">
              {hits.slice(0, MAX_RESULTS).map(({ product: p, matched }) => {
                const inStock = stockOf(p) > 0;
                const alternatives = p.equivalents
                  .map((e) => ({ ...e, product: PRODUCT_BY_ID.get(e.id)! }))
                  .filter((e) => stockOf(e.product) > 0);
                return (
                  <li key={p.id} className="card">
                    <div className="row">
                      <div className="main">
                        <div className="title">
                          {p.name} <span className="brand">{p.brand}</span>
                        </div>
                        <div className="vehicle">
                          {p.vehicle.make} {p.vehicle.model} {p.vehicle.engine} · {p.vehicle.from}–
                          {p.vehicle.to}
                        </div>
                        <div className="codes">
                          {p.codes.map((c) => (
                            <span
                              key={c.type}
                              className={matched?.type === c.type ? 'code hit' : 'code'}
                            >
                              <small>{c.type}</small> {c.value}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="facts">
                        <div>
                          <small>Precio de ejemplo</small>
                          <span className="value">{formatAmount(p.priceCents)}</span>
                        </div>
                        <div>
                          <small>Stock</small>
                          {renderStock(p)}
                        </div>
                        <div>
                          <small>Ubicación</small>
                          <span className="value place">{p.location}</span>
                        </div>
                        <div className="action">
                          {inStock ? (
                            <button className="primary" onClick={() => addToSale(p)}>
                              Agregar
                            </button>
                          ) : (
                            <button
                              aria-expanded={open === p.id}
                              onClick={() => setOpen(open === p.id ? null : p.id)}
                            >
                              Equivalentes con stock ({alternatives.length})
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="cost">
                        <span>Costo real {formatAmount(p.costCents)}</span>
                        <MarginDetail priceCents={p.priceCents} costCents={p.costCents} />
                      </div>
                    )}

                    {open === p.id && (
                      <div className="equivalents">
                        {alternatives.length === 0 && <p>Ningún equivalente tiene stock.</p>}
                        {alternatives.map(({ product: e, type }) => (
                          <div key={e.id} className="equivalent">
                            <span className="tag">
                              {type === 'IDENTICO' ? 'Idéntico' : 'Alternativo'}
                            </span>
                            <span className="grow">
                              {e.name} <span className="brand">{e.brand}</span>
                            </span>
                            <span>Precio de ejemplo {formatAmount(e.priceCents)}</span>
                            <span>Stock {stockOf(e)}</span>
                            <span className="place">{e.location}</span>
                            <button className="primary" onClick={() => addToSale(e)}>
                              Agregar
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <aside className="sale" aria-label="Venta">
            <h2>Venta rápida</h2>
            {lines.length === 0 && <p className="muted">Agrega repuestos desde el buscador.</p>}
            {lines.map((line) => {
              const p = productOf(line);
              const { bp, level } = minMargin(p);
              const below = isBelowMinimum(line.priceCents, p.costCents, bp);
              return (
                <div key={line.id} className={below ? 'line below' : 'line'}>
                  <div className="line-head">
                    <span>
                      {p.name} <span className="brand">{p.brand}</span>
                    </span>
                    <button
                      className="link"
                      aria-label={`Quitar ${p.name}`}
                      onClick={() => removeLine(line.id)}
                    >
                      Quitar
                    </button>
                  </div>
                  <div className="line-fields">
                    <label>
                      Cantidad
                      <input
                        type="number"
                        min={1}
                        max={stockOf(p)}
                        value={line.qty}
                        onChange={(e) =>
                          updateLine(line.id, {
                            qty: Math.max(1, Math.min(Number(e.target.value) || 1, stockOf(p))),
                          })
                        }
                      />
                    </label>
                    <label>
                      Precio de ejemplo
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={line.priceCents / 100}
                        onChange={(e) =>
                          updateLine(line.id, {
                            priceCents: Math.max(0, Math.round(Number(e.target.value) * 100)),
                          })
                        }
                      />
                    </label>
                  </div>
                  {isAdmin && (
                    <>
                      <MarginDetail priceCents={line.priceCents} costCents={p.costCents} />
                      <small className="muted">
                        Mínimo {formatBp(bp)} (por {level}). Cargas {formatBp(TAX_BP)}.
                      </small>
                    </>
                  )}
                  {below && (
                    <p className="alert" role="alert">
                      {isAdmin
                        ? `Bajo el margen mínimo de ${formatBp(bp)}.`
                        : 'Este precio necesita autorización.'}
                    </p>
                  )}
                </div>
              );
            })}

            {lines.length > 0 && (
              <div className="totals">
                <span>Total de ejemplo</span>
                <strong>{formatAmount(total)}</strong>
              </div>
            )}

            {belowMinimum.length > 0 && authorized && (
              <p className="ok" role="status">
                Autorización simulada aprobada para este precio, cantidad y líneas.
              </p>
            )}

            {needsAuthorization ? (
              <button className="primary wide" onClick={() => setAsking(true)}>
                Pedir autorización
              </button>
            ) : (
              <button className="primary wide" disabled={lines.length === 0} onClick={confirmSale}>
                Confirmar venta simulada
              </button>
            )}
            {notice && (
              <p className="ok" role="status">
                {notice}
              </p>
            )}
          </aside>
        </main>
      )}

      {asking && (
        <div className="overlay">
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Autorización simulada"
          >
            <h2>Autorización simulada</h2>
            <p>
              Un usuario autorizado revisa la venta. Vale solo para estos precios, cantidades y
              líneas: si cambia algo, hay que pedirla de nuevo.
            </p>
            <ul>
              {belowMinimum.map((l) => (
                <li key={l.id}>
                  {l.qty} × {productOf(l).name} a {formatAmount(l.priceCents)} (de ejemplo)
                </li>
              ))}
            </ul>
            <div className="dialog-actions">
              <button
                className="primary"
                autoFocus
                onClick={() => {
                  setAuthorizedFor(signature);
                  setAsking(false);
                }}
              >
                Aprobar (simulado)
              </button>
              <button onClick={() => setAsking(false)}>Rechazar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const INTAKE = [
  { id: 'SR-00031', qty: 24, unitCents: 1900 },
  { id: 'SR-00003', qty: 18, unitCents: 4500 },
  { id: 'SR-00005', qty: 10, unitCents: 12100 },
  { id: 'SR-00011', qty: 6, unitCents: 27100 },
];

function Intake({ isAdmin }: { isAdmin: boolean }) {
  const [freight, setFreight] = useState(32000);
  const [customs, setCustoms] = useState(46000);
  const [other, setOther] = useState(4000);
  const additional = freight + customs + other;
  const shares = prorate(
    additional,
    INTAKE.map((l) => l.qty * l.unitCents),
  );
  const purchase = INTAKE.reduce((sum, l) => sum + l.qty * l.unitCents, 0);

  if (!isAdmin) {
    return (
      <main className="intake">
        <h2>Ingreso de mercadería</h2>
        <p className="muted">
          Este perfil recibe la mercadería y registra cantidad y ubicación, sin ver costos.
        </p>
        <table>
          <thead>
            <tr>
              <th>Producto</th>
              <th className="num">Cantidad</th>
              <th>Ubicación</th>
            </tr>
          </thead>
          <tbody>
            {INTAKE.map((l) => {
              const p = PRODUCT_BY_ID.get(l.id)!;
              return (
                <tr key={l.id}>
                  <td>
                    {p.name} <span className="brand">{p.brand}</span>
                  </td>
                  <td className="num">{l.qty}</td>
                  <td className="place">{p.location}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </main>
    );
  }

  const field = (label: string, value: number, set: (v: number) => void) => (
    <label>
      {label}
      <input
        type="number"
        min={0}
        step={100}
        value={value / 100}
        onChange={(e) => set(Math.max(0, Math.round(Number(e.target.value) * 100)))}
      />
    </label>
  );

  return (
    <main className="intake">
      <h2>Ingreso de mercadería: cómo se calcula el costo real</h2>
      <p className="muted">
        Compra de ejemplo. Cambia flete, aduana u otros y mira cómo se reparte.{' '}
        <span className="tag tag-warn">reparto por valor, por confirmar</span>
      </p>
      <div className="fields">
        {field('Flete', freight, setFreight)}
        {field('Aduana', customs, setCustoms)}
        {field('Otros', other, setOther)}
        <div className="sum">
          <small>Costos adicionales</small>
          <strong>{formatAmount(additional)}</strong>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Producto</th>
            <th className="num">Cant.</th>
            <th className="num">Costo compra unit.</th>
            <th className="num">Parte de adicionales (línea)</th>
            <th className="num">Costo real unit.</th>
            <th>Margen al precio de ejemplo</th>
          </tr>
        </thead>
        <tbody>
          {INTAKE.map((l, i) => {
            const p = PRODUCT_BY_ID.get(l.id)!;
            const share = shares[i] ?? 0;
            const realCents = Math.round(l.unitCents + share / l.qty);
            return (
              <tr key={l.id}>
                <td>
                  {p.name} <span className="brand">{p.brand}</span>
                </td>
                <td className="num">{l.qty}</td>
                <td className="num">{formatAmount(l.unitCents)}</td>
                <td className="num">{formatAmount(share)}</td>
                <td className="num strong">{formatAmount(realCents)}</td>
                <td>
                  <MarginDetail priceCents={p.priceCents} costCents={realCents} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted">
        Compra {formatAmount(purchase)} + adicionales {formatAmount(additional)} ={' '}
        {formatAmount(purchase + additional)}. Costo real unit. = costo de compra + su parte de los
        adicionales ÷ cantidad.
      </p>
    </main>
  );
}

// Lo único que sobrevive a recargar: en la reunión, perder un apunte sería peor que cualquier fallo.
const NOTES_KEY = 'sisrep-prototipo-apuntes';
const BLANK_ROWS = 8;
const blank = (columns: number, rows: number) =>
  Array.from({ length: rows }, () => Array.from({ length: columns }, () => ''));

const QUESTION_COLUMNS = ['Pregunta', 'Respuesta del dueño', 'Decisión'];
const CORRECTION_COLUMNS = ['Producto o código', 'Qué está mal', 'Dato correcto'];

interface NotesState {
  questions: string[][];
  corrections: string[][];
}

const isGrid = (value: unknown, columns: number) =>
  Array.isArray(value) &&
  value.every(
    (row) =>
      Array.isArray(row) && row.length === columns && row.every((c) => typeof c === 'string'),
  );

function readNotes(): NotesState {
  const empty = {
    questions: blank(QUESTION_COLUMNS.length, BLANK_ROWS),
    corrections: blank(CORRECTION_COLUMNS.length, BLANK_ROWS),
  };
  try {
    const parsed = JSON.parse(
      localStorage.getItem(NOTES_KEY) ?? 'null',
    ) as Partial<NotesState> | null;
    if (
      parsed &&
      isGrid(parsed.questions, QUESTION_COLUMNS.length) &&
      isGrid(parsed.corrections, CORRECTION_COLUMNS.length)
    ) {
      return parsed as NotesState;
    }
  } catch {
    // Sin almacenamiento disponible, la página funciona igual, sin recordar.
  }
  return empty;
}

function NotesTable({
  title,
  columns,
  rows,
  onChange,
}: {
  title: string;
  columns: string[];
  rows: string[][];
  onChange: (rows: string[][]) => void;
}) {
  return (
    <section className="notes-section">
      <h3>{title}</h3>
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c}>
                  <textarea
                    aria-label={`${columns[c] ?? ''}, fila ${r + 1}`}
                    rows={2}
                    value={cell}
                    onChange={(e) =>
                      onChange(
                        rows.map((current, i) =>
                          i === r ? current.map((v, j) => (j === c ? e.target.value : v)) : current,
                        ),
                      )
                    }
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button className="no-print" onClick={() => onChange([...rows, columns.map(() => '')])}>
        Agregar fila
      </button>
    </section>
  );
}

function downloadMarkdown(notes: NotesState) {
  const date = new Date().toLocaleDateString('sv-SE');
  const markdown = notesToMarkdown(
    [
      { title: 'Preguntas y decisiones', columns: QUESTION_COLUMNS, rows: notes.questions },
      { title: 'Correcciones de datos', columns: CORRECTION_COLUMNS, rows: notes.corrections },
    ],
    date,
  );
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `apuntes-reunion-${date}.md`;
  link.click();
  URL.revokeObjectURL(url);
}

function Notes() {
  const [notes, setNotes] = useState<NotesState>(readNotes);

  useEffect(() => {
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
    } catch {
      // Sin almacenamiento disponible: se puede imprimir antes de cerrar.
    }
  }, [notes]);

  return (
    <main className="intake notes">
      <div className="notes-head">
        <h2>Apuntes de la reunión</h2>
        <div className="notes-actions no-print">
          <button onClick={() => downloadMarkdown(notes)}>Exportar a Markdown</button>
          <button onClick={() => window.print()}>Imprimir</button>
        </div>
      </div>
      <p className="muted no-print">Se guardan solo en este navegador, y sobreviven a recargar.</p>
      <NotesTable
        title="Preguntas y decisiones"
        columns={QUESTION_COLUMNS}
        rows={notes.questions}
        onChange={(questions) => setNotes((n) => ({ ...n, questions }))}
      />
      <NotesTable
        title="Correcciones de datos"
        columns={CORRECTION_COLUMNS}
        rows={notes.corrections}
        onChange={(corrections) => setNotes((n) => ({ ...n, corrections }))}
      />
    </main>
  );
}
