import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button } from '../../design/Button';
import { Card } from '../../design/Card';
import { Notice } from '../../design/Notice';
import { authedRequest } from '../../session/authed-request';
import { signOut } from '../../session/sign-out';
import styles from './HomeScreen.module.css';
import { useStayOnBack } from './useStayOnBack';

// Solo lo que esta pantalla muestra; el resto de la respuesta de /auth/me no se usa todavía.
const meResponse = z.object({ user: z.object({ username: z.string() }) });

export function HomeScreen() {
  const [username, setUsername] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  useStayOnBack();

  useEffect(() => {
    let mounted = true;
    authedRequest('/auth/me', { schema: meResponse }).then(
      ({ user }) => mounted && setUsername(user.username),
      () => mounted && setNotice('No se pudieron cargar los datos de la sesión.'),
    );
    return () => {
      mounted = false;
    };
  }, []);

  // Si la API no confirma, la sesión sigue: se avisa en vez de aparentar que se cerró (sign-out.ts).
  async function leave() {
    setNotice('');
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      setNotice('No se pudo cerrar la sesión. Vuelve a intentarlo.');
      setSigningOut(false);
    }
  }

  return (
    <main className={styles.screen}>
      <Card className={styles.card}>
        <h1 className={styles.title}>Inicio</h1>
        <Notice tone="danger">{notice}</Notice>
        {username !== null && (
          <p>
            Sesión iniciada como <strong>{username}</strong>.
          </p>
        )}
        <Button variant="secondary" loading={signingOut} onClick={() => void leave()}>
          Salir
        </Button>
      </Card>
    </main>
  );
}
