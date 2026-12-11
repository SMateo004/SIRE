import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { ApiError } from '../../api/errors';
import { fetchPlatformMe } from '../../api/platform';
import { PLATFORM } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Icon } from '../../design/Icon';
import { Notice } from '../../design/Notice';
import { signOut } from '../../session/sign-out';
import styles from '../counter/CounterLayout.module.css';

const NAV = [
  { to: '/plataforma', title: PLATFORM.nav.stores },
  { to: '/plataforma/auditoria', title: PLATFORM.nav.audit },
  { to: '/plataforma/sistema', title: PLATFORM.nav.system },
] as const;

export const errorText = (error: unknown, fallback: string): string => {
  if (!(error instanceof ApiError)) return fallback;
  const issues = error.issues.map((i) => i.message).join(' ');
  return issues ? `${error.message} ${issues}` : error.message;
};

/** Marco de la zona de plataforma: menú propio, nunca mezclado con el de una tienda (ADR-039). */
export function PlatformLayout({
  path,
  title,
  children,
}: {
  path: (typeof NAV)[number]['to'];
  title: string;
  children: ReactNode;
}) {
  const [name, setName] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let mounted = true;
    fetchPlatformMe().then(
      (me) => mounted && setName(me.user.fullName),
      (e: unknown) => mounted && setNotice(errorText(e, PLATFORM.meFailed)),
    );
    return () => {
      mounted = false;
    };
  }, []);

  async function leave() {
    try {
      await signOut();
    } catch {
      setNotice(PLATFORM.signOutFailed);
    }
  }

  return (
    <div className={styles.shell} data-mode="counter">
      <header className={styles.header}>
        <p className={styles.brand}>{PLATFORM.brand}</p>
        <div className={styles.session}>
          {name && <span className={styles.user}>{name}</span>}
          <Button variant="secondary" onClick={() => void leave()}>
            <span className={styles.withIcon}>
              <Icon name="logout" />
              Salir
            </span>
          </Button>
        </div>
      </header>
      <nav aria-label="Plataforma" className={styles.nav}>
        {NAV.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={styles.link}
            aria-current={item.to === path ? 'page' : undefined}
          >
            {item.title}
          </Link>
        ))}
      </nav>
      <main className={styles.main} aria-busy={name === null && notice === '' ? true : undefined}>
        <h1 className={styles.title}>{title}</h1>
        <Notice tone="danger">{notice}</Notice>
        {children}
      </main>
    </div>
  );
}
