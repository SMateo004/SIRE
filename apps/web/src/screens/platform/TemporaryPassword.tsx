import { USERS } from '../../copy/glossary';
import { Button } from '../../design/Button';
import { Dialog } from '../../design/Dialog';
import { formatWhen } from '../transfer/transfer-rules';
import styles from '../users/UsersScreen.module.css';

export type Secret = { user: string; password: string; expiresAt: string };

/** La contraseña temporal, una sola vez: al cerrar sale del estado y del DOM. */
export function TemporaryPassword({
  secret,
  onClose,
}: {
  secret: Secret | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={secret !== null}
      onClose={onClose}
      title={secret ? USERS.temporaryFor(secret.user) : USERS.temporaryTitle}
    >
      <p>{USERS.temporaryWarning}</p>
      <p className={styles.secret} data-testid="temporary-password">
        {secret?.password}
      </p>
      {secret && (
        <p className={styles.muted}>{USERS.temporaryExpires(formatWhen(secret.expiresAt))}</p>
      )}
      <Button onClick={onClose}>{USERS.temporaryDone}</Button>
    </Dialog>
  );
}
