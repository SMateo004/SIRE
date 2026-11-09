import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@sisrep/shared';
import { useEffect, useState } from 'react';

type ApiStatus = 'verificando' | 'disponible' | 'sin conexión';

// Pantalla provisional de 0A.1: comprueba que web, proxy y API están conectados.
// El shell real (tokens, login, sucursal) llega en 0B.5.
export function App() {
  const [status, setStatus] = useState<ApiStatus>('verificando');

  useEffect(() => {
    fetch('/health/live')
      .then((res) => setStatus(res.ok ? 'disponible' : 'sin conexión'))
      .catch(() => setStatus('sin conexión'));
  }, []);

  const now = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(new Date());

  return (
    <main>
      <h1>SIS REP</h1>
      <p>API: {status}</p>
      <p>{now}</p>
    </main>
  );
}
