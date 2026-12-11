import { useEffect, useRef } from 'react';

/** Tecla (`event.key`: 'F2', 'Escape'…) → qué hacer. */
export type ShortcutMap = Partial<Record<string, () => void>>;

/**
 * Atajos de teclado de la pantalla. Las teclas de función funcionan también con el foco en un campo
 * (el mostrador escribe y cobra sin soltar el teclado); con Ctrl, Alt o Meta no se toma nada, para no
 * pisar los atajos del navegador. Si una tecla tiene acción, el navegador no hace la suya (F3 buscar).
 */
export function useShortcuts(map: ShortcutMap, enabled = true) {
  const current = useRef(map);
  current.current = map;

  useEffect(() => {
    if (!enabled) return;
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
      const action = current.current[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
