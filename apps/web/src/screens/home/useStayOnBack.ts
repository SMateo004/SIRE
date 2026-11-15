import { useLocation, useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

declare module '@tanstack/react-router' {
  interface HistoryState {
    home?: 'guard' | 'held';
  }
}

/**
 * Atrás desde Inicio se queda en Inicio (W-35): no vuelve al login ni sale de la app. Las guardias
 * reemplazan la entrada del historial en cada paso del login, así que la de Inicio queda justo
 * encima de la página anterior a la app. Por eso Inicio deja debajo de sí una entrada propia
 * ("guard") y, cuando Atrás llega a ella, vuelve a poner encima la de Inicio ("held").
 */
export function useStayOnBack(): void {
  const router = useRouter();
  const location = useLocation();
  // StrictMode corre el efecto dos veces por entrada: solo la primera navega.
  const handled = useRef<string | undefined>(undefined);

  useEffect(() => {
    const { home, __TSR_key: key } = location.state;
    // Al salir, Inicio sigue montado un instante con la ruta del login: navegar ahí sería un bucle.
    if (location.pathname !== '/' || home === 'held' || handled.current === key) return;
    handled.current = key;
    void router.navigate(
      home === 'guard'
        ? { to: '/', state: { home: 'held' } }
        : { to: '/', replace: true, state: { home: 'guard' } },
    );
  }, [router, location]);
}
