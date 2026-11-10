import { RouterProvider } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { refreshSession } from '../session/refresh';
import { createAppRouter } from './router';

const defaultRouter = createAppRouter();

export function App({ router = defaultRouter }: { router?: ReturnType<typeof createAppRouter> }) {
  const [sessionChecked, setSessionChecked] = useState(false);

  useEffect(() => {
    let mounted = true;
    void refreshSession().then(() => {
      if (mounted) setSessionChecked(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // El router espera: si montara antes, la guardia mandaría al login a quien sí tiene sesión.
  if (!sessionChecked) return <p role="status">Cargando…</p>;
  return <RouterProvider router={router} />;
}
