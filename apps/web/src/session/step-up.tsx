import { type ReactNode, useCallback, useRef, useState } from 'react';
import { stepUp } from '../api/users';
import { ApiError } from '../api/errors';
import { Button } from '../design/Button';
import { Dialog } from '../design/Dialog';
import { Field } from '../design/Field';
import { Notice } from '../design/Notice';
import styles from './StepUp.module.css';

// Paso reciente (ADR-025 §2): las acciones sensibles del administrador piden un código vigente del 2FA.
// La acción se intenta primero; si la API contesta STEP_UP_REQUIRED, se pide el código, se confirma y se
// reintenta la misma acción una vez. El código no se guarda en ningún lado.

const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';
const CODE = /^\d{6}$/;

export const STEP_UP_COPY = {
  title: 'Confirma con tu código de autenticación',
  help: 'Esta es una acción sensible. Escribe el código de 6 dígitos de tu aplicación de autenticación.',
  field: 'Código de 6 dígitos',
  confirm: 'Confirmar',
  cancel: 'Cancelar',
  invalid: 'El código tiene 6 dígitos.',
  failed: 'El código no es válido o ya se usó. Espera al siguiente e inténtalo otra vez.',
  tooMany: 'Demasiados intentos. Espera un momento antes de volver a intentarlo.',
} as const;

type Pending = {
  retry: () => Promise<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
};

/**
 * `run(action)` ejecuta la acción; si pide el paso reciente, muestra el diálogo y la reintenta. Hay que
 * pintar `dialog` en la pantalla. Si el usuario cancela, `run` termina con el error original.
 */
export function useStepUp(): {
  run: <T>(action: () => Promise<T>) => Promise<T>;
  dialog: ReactNode;
} {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const pending = useRef<Pending | null>(null);
  const original = useRef<unknown>(null);

  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof ApiError && error.code === STEP_UP_REQUIRED)) throw error;
      original.current = error;
      return new Promise<T>((resolve, reject) => {
        pending.current = { retry: action, resolve: resolve as (v: unknown) => void, reject };
        setCode('');
        setNotice('');
        setOpen(true);
      });
    }
  }, []);

  function cancel() {
    setOpen(false);
    pending.current?.reject(original.current);
    pending.current = null;
  }

  async function confirm() {
    if (!CODE.test(code)) {
      setNotice(STEP_UP_COPY.invalid);
      return;
    }
    const current = pending.current;
    if (!current) return;
    setSending(true);
    try {
      await stepUp(code);
    } catch (error) {
      setNotice(
        error instanceof ApiError && error.status === 429
          ? STEP_UP_COPY.tooMany
          : STEP_UP_COPY.failed,
      );
      setSending(false);
      return;
    }
    setOpen(false);
    pending.current = null;
    try {
      current.resolve(await current.retry());
    } catch (error) {
      current.reject(error);
    } finally {
      setSending(false);
    }
  }

  const dialog = (
    <Dialog open={open} onClose={cancel} title={STEP_UP_COPY.title}>
      <p>{STEP_UP_COPY.help}</p>
      <Field
        label={STEP_UP_COPY.field}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void confirm();
          }
        }}
      />
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} onClick={() => void confirm()}>
          {STEP_UP_COPY.confirm}
        </Button>
        <Button variant="secondary" onClick={cancel}>
          {STEP_UP_COPY.cancel}
        </Button>
      </div>
    </Dialog>
  );

  return { run, dialog };
}
