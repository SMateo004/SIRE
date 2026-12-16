import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { fetchDailyReport } from '../../api/admin';
import { listQuotes, type Me } from '../../api/counter';
import { HOME, SHORTCUTS } from '../../copy/glossary';
import { type CounterPath, canReturnSale, canVoidSale, screensFor } from '../../counter/rules';
import { Icon } from '../../design/Icon';
import { ShortcutBar } from '../../design/ShortcutBar';
import shortcutStyles from '../../design/ShortcutBar.module.css';
import { todayInBolivia } from '../cash/CashScreen';
import { CounterLayout, HOME_PATH } from '../counter/CounterLayout';
import { SCREEN_ICONS } from '../counter/screen-icons';
import styles from './HomeScreen.module.css';
import { useStayOnBack } from './useStayOnBack';

export function HomeScreen() {
  useStayOnBack();
  return <CounterLayout path={HOME_PATH}>{(me) => <Home me={me} />}</CounterLayout>;
}

const NAV_KEYS = SHORTCUTS.nav as Partial<Record<CounterPath, string>>;
const TASK_ORDER = Object.keys(HOME.task) as CounterPath[];

/** Las tareas que el usuario puede hacer, en el orden del glosario (las del mostrador primero). */
export function tasksFor(permissions: readonly string[]): CounterPath[] {
  const allowed = new Set(screensFor(permissions).map((s) => s.path));
  return TASK_ORDER.filter((path) => allowed.has(path));
}

interface Pending {
  to: CounterPath;
  text: string;
}

/**
 * Inicio por tareas: qué se puede hacer (con su atajo) y lo pendiente de hoy en la sucursal activa.
 * Los pendientes salen de lo que ya da la API: cotizaciones abiertas (GET /cotizaciones) y la caja
 * de hoy (GET /reportes/ventas-del-dia, con reporte.ver).
 */
function Home({ me }: { me: Me }) {
  const tasks = tasksFor(me.permissions);
  const pending = usePending(me);
  const branch = me.branches.find((b) => b.id === me.activeBranchId);
  const cannotReverse = !canReturnSale(me.permissions) && !canVoidSale(me.permissions);

  return (
    <div className={styles.home}>
      <ShortcutBar
        label={SHORTCUTS.bar}
        hints={tasks
          .filter((path) => NAV_KEYS[path])
          .map((path) => ({ keys: NAV_KEYS[path]!, action: HOME.task[path].toLowerCase() }))}
      />
      <p>
        {HOME.signedInAs} <strong>{me.user.username}</strong>.
      </p>

      <section aria-labelledby="tareas" className={styles.section}>
        <h2 id="tareas" className={styles.subtitle}>
          {HOME.tasks}
        </h2>
        <ul aria-label={HOME.tasks} className={styles.tasks}>
          {tasks.map((path) => (
            <li key={path}>
              <Link to={path} className={styles.task} aria-keyshortcuts={NAV_KEYS[path]}>
                <Icon name={SCREEN_ICONS[path]} />
                <span>{HOME.task[path]}</span>
                {NAV_KEYS[path] && (
                  <kbd className={[shortcutStyles.key, styles.key].join(' ')} aria-hidden="true">
                    {NAV_KEYS[path]}
                  </kbd>
                )}
              </Link>
            </li>
          ))}
        </ul>
        {cannotReverse && <p className={styles.note}>{HOME.askForReturns}</p>}
      </section>

      <section aria-labelledby="pendientes" className={styles.section}>
        <h2 id="pendientes" className={styles.subtitle}>
          {HOME.pending}
        </h2>
        {branch === undefined ? (
          <p className={styles.note}>{HOME.noBranch}</p>
        ) : pending === 'failed' ? (
          <p className={styles.note}>{HOME.loadFailed}</p>
        ) : pending === null ? null : pending.length === 0 ? (
          <p role="status">{HOME.nothingPending}</p>
        ) : (
          // Cada pendiente es un enlace: lleva a la pantalla donde se resuelve.
          <ul aria-label={HOME.pending} className={styles.pending}>
            {pending.map((p) => (
              <li key={p.to}>
                <Link to={p.to} className={styles.pendingLink}>
                  <Icon name={SCREEN_ICONS[p.to]} />
                  {p.text}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** null mientras carga; 'failed' si algo falló (Inicio sigue sirviendo para ir a las tareas). */
function usePending(me: Me): Pending[] | null | 'failed' {
  const [pending, setPending] = useState<Pending[] | null | 'failed'>(null);
  const branch = me.branches.find((b) => b.id === me.activeBranchId);
  const paths = new Set(screensFor(me.permissions).map((s) => s.path));
  const quotes = paths.has('/cotizacion');
  const cash = paths.has('/caja');

  useEffect(() => {
    if (!branch) return;
    let mounted = true;
    setPending(null);
    Promise.all([
      quotes ? listQuotes() : Promise.resolve(null),
      cash ? fetchDailyReport(todayInBolivia(), branch.id) : Promise.resolve(null),
    ]).then(
      ([quoteList, report]) => {
        if (!mounted) return;
        const found: Pending[] = [];
        if (report && report.cashClose.close === null) {
          found.push({ to: '/caja', text: HOME.cashOpen(branch.name) });
        }
        const open = quoteList?.items.filter((q) => q.status === 'OPEN').length ?? 0;
        if (open > 0) found.push({ to: '/cotizacion', text: HOME.openQuotes(open) });
        setPending(found);
      },
      () => mounted && setPending('failed'),
    );
    return () => {
      mounted = false;
    };
  }, [branch?.id, branch?.name, quotes, cash]);

  return pending;
}
