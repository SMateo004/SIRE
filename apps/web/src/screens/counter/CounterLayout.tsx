import { Link } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { chooseBranch, fetchMe, type Me } from '../../api/counter';
import { ApiError } from '../../api/errors';
import { COUNTER_TITLES, type CounterPath, screensFor } from '../../counter/rules';
import { Button } from '../../design/Button';
import { Notice } from '../../design/Notice';
import { signOut } from '../../session/sign-out';
import styles from './CounterLayout.module.css';

type CounterLayoutProps = {
  path: CounterPath;
  /** La pantalla trabaja en la sucursal activa (venta, cotización, compra). */
  needsBranch?: boolean;
  children: (me: Me) => ReactNode;
};

/**
 * Marco de las pantallas del mostrador: menú con lo que el usuario puede usar, sucursal activa y
 * salida. En mostrador nada se anima (data-mode="counter", FLUJOS.md §5).
 */
export function CounterLayout({ path, needsBranch = false, children }: CounterLayoutProps) {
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

  const screens = me ? screensFor(me.permissions) : [];
  const allowed = screens.some((s) => s.path === path);

  return (
    <div className={styles.shell} data-mode="counter">
      <header className={styles.header}>
        <nav aria-label="Mostrador" className={styles.nav}>
          <Link to="/" className={styles.link}>
            Inicio
          </Link>
          {screens.map((s) => (
            <Link
              key={s.path}
              to={s.path}
              className={styles.link}
              aria-current={s.path === path ? 'page' : undefined}
            >
              {s.title}
            </Link>
          ))}
        </nav>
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
          <Button variant="secondary" onClick={() => void leave()}>
            Salir
          </Button>
        </div>
      </header>
      {/* Ocupado hasta saber quién es el usuario: el contenido depende de sus permisos. */}
      <main className={styles.main} aria-busy={me === null && notice === '' ? true : undefined}>
        <h1 className={styles.title}>{COUNTER_TITLES[path]}</h1>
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
