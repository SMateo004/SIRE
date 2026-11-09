import { type ReactNode, type SyntheticEvent, useId, useLayoutEffect, useRef } from 'react';
import styles from './Dialog.module.css';

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
};

/**
 * Usa showModal(): el navegador deja inerte el resto de la página, cierra con Esc y devuelve el foco.
 * El contenido solo existe mientras está abierto, para que un dato sensible no quede en el DOM.
 */
export function Dialog({ open, onClose, title, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // Efecto de layout: su limpieza corre antes de quitar el elemento, y un <dialog> ya quitado
  // no devuelve el foco.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  function handleClose(event: SyntheticEvent<HTMLDialogElement>) {
    // El evento es asíncrono: en StrictMode llega el del cierre simulado con el diálogo ya reabierto.
    if (open && !event.currentTarget.open) onClose();
  }

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={titleId} onClose={handleClose}>
      {open && (
        <>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          {children}
        </>
      )}
    </dialog>
  );
}
