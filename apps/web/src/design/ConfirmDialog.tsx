import type { ReactNode } from 'react';
import { Button } from './Button';
import styles from './ConfirmDialog.module.css';
import { Dialog } from './Dialog';

type ConfirmDialogProps = {
  open: boolean;
  /** La pregunta: «¿Anular la venta N.º 12?». */
  title: string;
  /** Qué pasa si se confirma, y si se puede deshacer. */
  children: ReactNode;
  /** El verbo de la acción: «Sí, anular». */
  confirmLabel: string;
  sending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Confirmación antes de algo que no se deshace: la misma forma en todas las pantallas (pregunta,
 * consecuencia, «Sí, …» y «Cancelar»). Esc cancela (Dialog).
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <Dialog open={props.open} onClose={props.onCancel} title={props.title}>
      <div className={styles.body}>{props.children}</div>
      <div className={styles.actions}>
        <Button loading={props.sending ?? false} onClick={props.onConfirm}>
          {props.confirmLabel}
        </Button>
        <Button variant="secondary" onClick={props.onCancel}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}
