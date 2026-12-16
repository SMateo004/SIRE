import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { chooseBranch, fetchMe, type Me } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { COUNTER_TITLES, type CounterPath, screensFor } from '../../counter/rules';
import { HOME, PLATFORM, SHORTCUTS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Icon } from '../../design/Icon';
import { Notice } from '../../design/Notice';
import { type ShortcutHint, ShortcutBar } from '../../design/ShortcutBar';
import shortcutStyles from '../../design/ShortcutBar.module.css';
import { useShortcuts } from '../../design/useShortcuts';
import { getSupportStore } from '../../session/access-token';
import { leaveSupport, signOut } from '../../session/sign-out';
import styles from './CounterLayout.module.css';
import { SCREEN_ICONS } from './screen-icons';

/** Inicio usa el mismo marco que las pantallas del mostrador. */
export const HOME_PATH = '/';

type NavShortcutPath = keyof typeof SHORTCUTS.nav;
const NAV_KEYS = SHORTCUTS.nav as Partial<Record<CounterPath, string>>;

type CounterLayoutProps = {
  path: CounterPath | typeof HOME_PATH;
  /** Atajos de la pantalla, a la vista debajo del título. */
  shortcuts?: readonly ShortcutHint[];
  /** La pantalla trabaja en la sucursal activa (venta, cotización, compra). */
  needsBranch?: boolean;
  children: (me: Me) => ReactNode;
};

/**
 * Marco de las pantallas del mostrador: menú con lo que el usuario puede usar, sucursal activa y
 * salida. En mostrador nada se anima (data-mode="counter", FLUJOS.md §5).
 */
export function CounterLayout({
  path,
  shortcuts = [],
  needsBranch = false,
  children,
}: CounterLayoutProps) {
  const navigate = useNavigate();
  const [me, setMe] = useState<Me | null>(null);
  const [notice, setNotice] = useState('');
  const [changing, setChanging] = useState(false);

  const load = useCallback(async () => {
    try {
      setMe(await fetchMe());
    } catch {
      setNotice('No se pudieron cargar los datos de la sesión.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeBranch(code: string) {
    setNotice('');
    setChanging(true);
    try {
      await chooseBranch(code);
      await load();
    } catch (error) {
      setNotice(
        error instanceof ApiError ? error.message : 'No se pudo cambiar la sucursal activa.',
      );
    } finally {
      setChanging(false);
    }
  }

  async function leave() {
    try {
      await signOut();
    } catch {
      setNotice('No se pudo cerrar la sesión. Vuelve a intentarlo.');
    }
  }

  const support = getSupportStore();

  async function exitSupport() {
    try {
      await leaveSupport();
    } catch {
      setNotice(PLATFORM.support.leaveFailed);
    }
  }

  const screens = me ? screensFor(me.permissions) : [];
  const allowed = path === HOME_PATH || screens.some((s) => s.path === path);

  // F2, F3 y F4 abren venta, búsqueda y cotización desde cualquier pantalla del mostrador.
  useShortcuts(
    Object.fromEntries(
      screens
        .filter((s) => s.path in SHORTCUTS.nav)
        .map((s) => [
          SHORTCUTS.nav[s.path as NavShortcutPath],
          () => void navigate({ to: s.path }),
        ]),
    ),
  );

  return (
    <div className={styles.shell} data-mode="counter">
      <header className={styles.header}>
        {support && (
          <section aria-label={PLATFORM.support.region} className={styles.support}>
            <strong>{PLATFORM.support.banner(support.name)}</strong>
            <Button onClick={() => void exitSupport()}>{PLATFORM.support.leave}</Button>
          </section>
        )}
        <p className={styles.brand}>Sistema de repuestos</p>
        <div className={styles.session}>
          {me && me.branches.length > 0 && (
            <label className={styles.branch}>
              Sucursal activa
              <select
                value={me.branches.find((b) => b.id === me.activeBranchId)?.code ?? ''}
                disabled={changing}
                onChange={(event) => void changeBranch(event.target.value)}
              >
                {me.activeBranchId === null && <option value="">Sin elegir</option>}
                {me.branches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {me && <span className={styles.user}>{me.user.username}</span>}
          {!support && (
            <Button variant="secondary" onClick={() => void leave()}>
              <span className={styles.withIcon}>
                <Icon name="logout" />
                Salir
              </span>
            </Button>
          )}
        </div>
      </header>
      <nav aria-label="Mostrador" className={styles.nav}>
        <Link to="/" className={styles.link} aria-current={path === HOME_PATH ? 'page' : undefined}>
          <Icon name="home" />
          Inicio
        </Link>
        {screens.map((s) => (
          <Link
            key={s.path}
            to={s.path}
            className={styles.link}
            aria-current={s.path === path ? 'page' : undefined}
            aria-keyshortcuts={NAV_KEYS[s.path]}
          >
            <Icon name={SCREEN_ICONS[s.path]} />
            {s.title}
            {NAV_KEYS[s.path] && (
              // Fuera del nombre accesible (lo dice aria-keyshortcuts): el enlace sigue llamándose igual.
              <kbd className={[shortcutStyles.key, styles.navKey].join(' ')} aria-hidden="true">
                {NAV_KEYS[s.path]}
              </kbd>
            )}
          </Link>
        ))}
      </nav>
      {/* Ocupado hasta saber quién es el usuario: el contenido depende de sus permisos. */}
      <main className={styles.main} aria-busy={me === null && notice === '' ? true : undefined}>
        <h1 className={styles.title}>{path === HOME_PATH ? HOME.title : COUNTER_TITLES[path]}</h1>
        <ShortcutBar label={SHORTCUTS.bar} hints={shortcuts} />
        <Notice tone="danger">{notice}</Notice>
        {me === null ? null : !allowed ? (
          <p>No tienes permiso para usar esta pantalla.</p>
        ) : needsBranch && me.activeBranchId === null ? (
          <p>Elige la sucursal activa para continuar.</p>
        ) : (
          children(me)
        )}
      </main>
    </div>
  );
}
